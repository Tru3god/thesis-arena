import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const fixture = await readFile(
  new URL("../supabase/tests/fixtures/stage-b.sql", import.meta.url),
  "utf8",
);
const migrationDir = new URL("../supabase/migrations/", import.meta.url);
const migrationName = (await readdir(migrationDir)).find((name) =>
  name.endsWith("_complete_thesis_architecture.sql"),
);
const migration = await readFile(new URL(migrationName, migrationDir), "utf8");
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const newcomer = "33333333-3333-4333-8333-333333333333";
const thesis = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const demo = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const params = [alice, bob];

async function baseline() {
  const db = new PGlite();
  await db.exec(fixture);
  await db.query("INSERT INTO auth.users (id) VALUES ($1),($2)", params);
  await db.query(
    `INSERT INTO public.profiles(id,username,display_name,bio,created_at)
    VALUES ($1,'alice','Alice','Existing biography','2025-01-01'),($2,'bob','Bob',NULL,'2025-02-01')`,
    params,
  );
  await db.query(
    `INSERT INTO public.theses(id,slug,author_id,asset,ticker,position,headline,reasoning,
    conviction,horizon,target,invalidation,evidence) VALUES
    ($1,'existing-thesis',$2,'Bitcoin','BTC','Bullish','Existing thesis headline',repeat('r',60),7,
    '12 months','120000',repeat('i',20),ARRAY['https://example.com/one','https://example.com/two'])`,
    [thesis, alice],
  );
  await db.query(
    `INSERT INTO public.theses(id,slug,asset,ticker,position,headline,reasoning,
    conviction,horizon,target,invalidation,is_demo,created_at) VALUES
    ($1,'existing-demo','Ether','ETH','Bearish','Existing demo headline',repeat('r',60),5,
    '2 years','$120k',repeat('i',20),true,'2025-03-01')`,
    [demo],
  );
  await db.query(
    `INSERT INTO public.thesis_updates(thesis_id,author_id,body,created_at)
    VALUES($1,$2,'An existing update','2025-04-01')`,
    [thesis, alice],
  );
  await db.query(
    `INSERT INTO public.thesis_comments(thesis_id,author_id,body) VALUES($1,$2,'An existing comment')`,
    [thesis, bob],
  );
  await db.query(`INSERT INTO public.thesis_votes(thesis_id,user_id,side) VALUES($1,$2,'agree')`, [
    thesis,
    bob,
  ]);
  return db;
}

// Every API-role scenario is isolated and rolled back, including expected errors.
async function asRole(db, role, user, body) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    return await body();
  } finally {
    await db.exec("ROLLBACK");
  }
}
async function rejectsCode(action, code) {
  await assert.rejects(action, (error) => error.code === code);
}

await test("Stage B architecture migration and API-role security", async (t) => {
  const db = await baseline();
  const oldTables = ["profiles", "theses", "thesis_updates", "thesis_comments", "thesis_votes"];
  const before = new Map();
  const columns = new Map();
  for (const table of oldTables) {
    columns.set(
      table,
      (
        await db.query(
          `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,
          [table],
        )
      ).rows.map((r) => r.column_name),
    );
    before.set(
      table,
      (
        await db.query(
          `SELECT * FROM public.${table} ORDER BY ${table === "thesis_votes" ? "thesis_id,user_id" : "id"}`,
        )
      ).rows,
    );
  }
  try {
    await db.exec(migration);
    await t.test("preserves every original Stage B field and record", async () => {
      for (const table of oldTables) {
        const list = columns
          .get(table)
          .map((col) => `"${col}"`)
          .join(",");
        assert.deepEqual(
          (
            await db.query(
              `SELECT ${list} FROM public.${table} ORDER BY ${table === "thesis_votes" ? "thesis_id,user_id" : "id"}`,
            )
          ).rows,
          before.get(table),
        );
      }
    });
    await t.test(
      "backfills aliases without losing multi-link evidence or ambiguous prices",
      async () => {
        const row = (await db.query("SELECT * FROM theses WHERE id=$1", [thesis])).rows[0];
        assert.equal(row.user_id, alice);
        assert.equal(row.asset_name, "Bitcoin");
        assert.equal(row.direction, "bullish");
        assert.equal(row.time_horizon, "12 months");
        assert.equal(Number(row.target_price), 120000);
        assert.equal(row.evidence.length, 2);
        assert.equal(row.evidence_url, row.evidence[0]);
        const d = (await db.query("SELECT * FROM theses WHERE id=$1", [demo])).rows[0];
        assert.equal(d.user_id, null);
        assert.equal(d.target, "$120k");
        assert.equal(d.target_price, null);
      },
    );
    await t.test(
      "installs validated account foreign keys, RLS, required indexes and the save uniqueness index",
      async () => {
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::integer AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=ANY($1) AND c.relrowsecurity`,
              [[...oldTables, "saved_theses"]],
            )
          ).rows[0].n,
          6,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::integer n FROM pg_constraint WHERE conname LIKE 'thesis_arch_%_fk' AND convalidated`,
            )
          ).rows[0].n,
          9,
        );
        for (const name of [
          "thesis_arch_latest",
          "thesis_arch_ticker",
          "thesis_arch_author",
          "thesis_arch_saved_feed",
          "thesis_arch_saved_unique",
        ])
          assert.ok((await db.query("SELECT to_regclass($1) AS found", [name])).rows[0].found);
      },
    );
    await t.test(
      "new auth registrations create a profile without trusting a supplied username",
      async () => {
        await db.query(
          `INSERT INTO auth.users(id,raw_user_meta_data) VALUES($1,'{"username":"alice","full_name":"New Member"}')`,
          [newcomer],
        );
        const row = (await db.query("SELECT * FROM profiles WHERE id=$1", [newcomer])).rows[0];
        assert.match(row.username, /^user_[a-f0-9]{19}$/);
        assert.equal(row.display_name, "New Member");
        assert.equal(row.onboarding_completed, false);
        assert.equal(
          (await db.query("SELECT onboarding_completed FROM profiles WHERE id=$1", [alice])).rows[0]
            .onboarding_completed,
          true,
        );
      },
    );
    await t.test("public visitors can read profiles and published theses", () =>
      asRole(db, "anon", null, async () => {
        assert.equal((await db.query("SELECT id FROM theses")).rows.length, 2);
        assert.equal((await db.query("SELECT id FROM profiles")).rows.length, 3);
      }),
    );
    await t.test("anonymous publishing is denied", () =>
      rejectsCode(
        () =>
          asRole(db, "anon", null, () =>
            db.query("INSERT INTO theses(headline) VALUES($1)", ["Anonymous thesis"]),
          ),
        "42501",
      ),
    );
    const canonicalSql = `INSERT INTO theses(user_id,asset_name,ticker,direction,headline,reasoning,conviction,time_horizon,
      target_price,evidence_url,invalidation,created_at,author_name,author_handle)
      VALUES($1,'Bitcoin','BTC','bullish','A canonical publication',repeat('r',60),7,'12 months',120000,
      'https://example.com/report',repeat('i',20),'1900-01-01','Spoofed','spoofed') RETURNING *`;
    await t.test(
      "canonical inserts work and server supplies identity details, slug and timestamp",
      () =>
        asRole(db, "authenticated", alice, async () => {
          const row = (await db.query(canonicalSql, [alice])).rows[0];
          assert.equal(row.author_id, alice);
          assert.equal(row.author_name, "Alice");
          assert.equal(row.author_handle, "alice");
          assert.equal(row.asset, "Bitcoin");
          assert.equal(row.position, "Bullish");
          assert.equal(row.horizon, "12 months");
          assert.equal(row.target, "120000");
          assert.deepEqual(row.evidence, ["https://example.com/report"]);
          assert.match(row.slug, /^thesis-/);
          assert.ok(row.created_at.getFullYear() >= 2026);
        }),
    );
    await t.test("existing application inserts still work", () =>
      asRole(db, "authenticated", alice, async () => {
        const row = (
          await db.query(
            `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation)
        VALUES($1,'Bitcoin','BTC','Bearish','A legacy publication',repeat('r',60),6,'1 month',repeat('i',20)) RETURNING *`,
            [alice],
          )
        ).rows[0];
        assert.equal(row.user_id, alice);
        assert.equal(row.direction, "bearish");
        assert.equal(row.asset_name, "Bitcoin");
      }),
    );
    await t.test("publishing as another account is denied", () =>
      rejectsCode(
        () => asRole(db, "authenticated", alice, () => db.query(canonicalSql, [bob])),
        "42501",
      ),
    );
    await t.test("contradictory canonical and legacy authors are rejected", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query(`INSERT INTO theses(user_id,author_id) VALUES($1,$2)`, [alice, bob]),
          ),
        "P0001",
      ),
    );
    await t.test("conviction outside 1–10 is rejected", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query(
              `INSERT INTO theses(user_id,asset_name,ticker,direction,headline,reasoning,conviction,time_horizon,invalidation)
      VALUES($1,'Bitcoin','BTC','bullish','Invalid conviction',repeat('r',60),11,'1 month',repeat('i',20))`,
              [alice],
            ),
          ),
        "23514",
      ),
    );
    await t.test("client edits to original theses are denied", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query("UPDATE theses SET headline=$1 WHERE id=$2", [
              "Changed original headline",
              thesis,
            ]),
          ),
        "42501",
      ),
    );
    await t.test("the original trigger also prevents privileged edits and deletion", async () => {
      await rejectsCode(
        () =>
          db.query("UPDATE theses SET reasoning=$1 WHERE id=$2", ["Rewritten reasoning", thesis]),
        "P0001",
      );
      await rejectsCode(() => db.query("DELETE FROM theses WHERE id=$1", [thesis]), "P0001");
      await rejectsCode(
        () => db.query("UPDATE theses SET asset_name=$1 WHERE id=$2", ["Changed asset", thesis]),
        "P0001",
      );
    });
    await t.test("users can save their own bookmarks", () =>
      asRole(db, "authenticated", alice, async () => {
        const row = (
          await db.query(
            "INSERT INTO saved_theses(user_id,thesis_id,created_at) VALUES($1,$2,$3) RETURNING *",
            [alice, thesis, "1900-01-01"],
          )
        ).rows[0];
        assert.ok(row.id);
        assert.ok(row.created_at.getFullYear() >= 2026);
      }),
    );
    await t.test("duplicate bookmarks are prevented", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, async () => {
            await db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [
              alice,
              thesis,
            ]);
            await db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [
              alice,
              thesis,
            ]);
          }),
        "23505",
      ),
    );
    await t.test("saving as another user is denied", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [bob, thesis]),
          ),
        "42501",
      ),
    );
    await db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [bob, thesis]);
    await t.test("another user cannot read or delete private bookmarks", () =>
      asRole(db, "authenticated", alice, async () => {
        assert.deepEqual((await db.query("SELECT * FROM saved_theses")).rows, []);
        assert.deepEqual((await db.query("DELETE FROM saved_theses RETURNING id")).rows, []);
      }),
    );
    await t.test("anonymous bookmark access is denied", () =>
      rejectsCode(
        () => asRole(db, "anon", null, () => db.query("SELECT * FROM saved_theses")),
        "42501",
      ),
    );
    await t.test("bookmark ownership cannot be reassigned", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", bob, () =>
            db.query("UPDATE saved_theses SET user_id=$1", [alice]),
          ),
        "42501",
      ),
    );
    await t.test("bookmarks require an existing thesis", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [
              alice,
              "ffffffff-ffff-4fff-8fff-ffffffffffff",
            ]),
          ),
        "23503",
      ),
    );
    await t.test("authors can append updates using canonical names and a server timestamp", () =>
      asRole(db, "authenticated", alice, async () => {
        const row = (
          await db.query(
            "INSERT INTO thesis_updates(user_id,thesis_id,content,created_at) VALUES($1,$2,$3,$4) RETURNING *",
            [alice, thesis, "A new author update", "1900-01-01"],
          )
        ).rows[0];
        assert.equal(row.body, row.content);
        assert.equal(row.author_id, alice);
        assert.ok(row.created_at.getFullYear() >= 2026);
      }),
    );
    await t.test("other users cannot append to an author’s thesis", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", bob, () =>
            db.query("INSERT INTO thesis_updates(user_id,thesis_id,content) VALUES($1,$2,$3)", [
              bob,
              thesis,
              "An unauthorized update",
            ]),
          ),
        "42501",
      ),
    );
    await t.test("authors cannot edit existing updates", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", alice, () =>
            db.query("UPDATE thesis_updates SET content=$1", ["Rewritten update"]),
          ),
        "42501",
      ),
    );
    await t.test("existing comments still get profile identity and a server timestamp", () =>
      asRole(db, "authenticated", alice, async () => {
        const row = (
          await db.query(
            "INSERT INTO thesis_comments(author_id,thesis_id,body,author_name,created_at) VALUES($1,$2,$3,$4,$5) RETURNING *",
            [alice, thesis, "A test comment", "Spoofed", "1900-01-01"],
          )
        ).rows[0];
        assert.equal(row.author_name, "Alice");
        assert.ok(row.created_at.getFullYear() >= 2026);
      }),
    );
    await t.test("a changed vote replaces the same user’s vote rather than duplicating it", () =>
      asRole(db, "authenticated", bob, async () => {
        await db.query(
          `INSERT INTO thesis_votes(user_id,thesis_id,side,created_at) VALUES($1,$2,'disagree','1900-01-01')
        ON CONFLICT(thesis_id,user_id) DO UPDATE SET side=excluded.side,created_at=excluded.created_at`,
          [bob, thesis],
        );
        const votes = (await db.query("SELECT * FROM thesis_votes")).rows;
        assert.equal(votes.length, 1);
        assert.equal(votes[0].side, "disagree");
        assert.ok(votes[0].created_at.getFullYear() >= 2026);
        assert.deepEqual((await db.query("SELECT * FROM thesis_vote_counts($1)", [thesis])).rows, [
          { agree: 0, disagree: 1 },
        ]);
      }),
    );
    await t.test("users cannot claim an existing username", () =>
      rejectsCode(
        () =>
          asRole(db, "authenticated", bob, () =>
            db.query("UPDATE profiles SET username='alice' WHERE id=$1", [bob]),
          ),
        "23505",
      ),
    );
    await t.test(
      "auto-created profiles can complete onboarding without changing their account ID",
      () =>
        asRole(db, "authenticated", newcomer, async () => {
          const row = (
            await db.query(
              `UPDATE profiles SET username='new_member',display_name='Chosen name',
        onboarding_completed=true,created_at='1900-01-01',updated_at='1900-01-01' WHERE id=$1 RETURNING *`,
              [newcomer],
            )
          ).rows[0];
          assert.equal(row.username, "new_member");
          assert.equal(row.onboarding_completed, true);
          assert.ok(row.created_at.getFullYear() >= 2026);
          assert.ok(row.updated_at.getFullYear() >= 2026);
        }),
    );
    await t.test("users cannot edit another profile", () =>
      asRole(db, "authenticated", alice, async () => {
        assert.deepEqual(
          (
            await db.query("UPDATE profiles SET display_name=$1 WHERE id=$2 RETURNING id", [
              "Impersonated",
              bob,
            ])
          ).rows,
          [],
        );
      }),
    );
    await t.test("API roles cannot truncate or invoke private signup functions", async () => {
      for (const role of ["anon", "authenticated"]) {
        for (const table of [...oldTables, "saved_theses"])
          assert.equal(
            (
              await db.query("SELECT has_table_privilege($1,$2,'TRUNCATE') AS allowed", [
                role,
                table,
              ])
            ).rows[0].allowed,
            false,
          );
        assert.equal(
          (
            await db.query(
              "SELECT has_function_privilege($1,'thesis_private.create_profile(uuid,jsonb)','EXECUTE') AS allowed",
              [role],
            )
          ).rows[0].allowed,
          false,
        );
      }
    });
    await t.test(
      "rerunning refuses an existing architecture instead of overwriting it",
      async () => {
        await rejectsCode(() => db.exec(migration), "P0001");
        await db.exec("ROLLBACK");
        assert.equal((await db.query("SELECT count(*)::integer n FROM theses")).rows[0].n, 2);
      },
    );
  } finally {
    await db.close();
  }
});

await test("pre-existing saved_theses data is reused", async () => {
  const db = await baseline();
  try {
    await db.exec(
      "CREATE TABLE saved_theses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,thesis_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now())",
    );
    await db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [alice, thesis]);
    const before = (await db.query("SELECT * FROM saved_theses")).rows;
    await db.exec(migration);
    assert.deepEqual((await db.query("SELECT * FROM saved_theses")).rows, before);
  } finally {
    await db.close();
  }
});
await test("orphaned profiles abort the upgrade and roll back all additions", async () => {
  const db = await baseline();
  try {
    await db.query("INSERT INTO profiles(id,username,display_name) VALUES($1,'orphan','Orphan')", [
      newcomer,
    ]);
    await rejectsCode(() => db.exec(migration), "23503");
    await db.exec("ROLLBACK");
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::integer n FROM information_schema.columns WHERE table_name='theses' AND column_name='user_id'",
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await db.query("SELECT count(*)::integer n FROM profiles WHERE username='orphan'")).rows[0]
        .n,
      1,
    );
  } finally {
    await db.close();
  }
});
await test("an empty unrelated database is refused", async () => {
  const db = new PGlite();
  try {
    await rejectsCode(() => db.exec(migration), "P0001");
    await db.exec("ROLLBACK");
    assert.equal(
      (await db.query("SELECT to_regclass('public.profiles') value")).rows[0].value,
      null,
    );
  } finally {
    await db.close();
  }
});

await test("existing auth accounts receive missing profiles without replacing another profile", async () => {
  const db = await baseline();
  try {
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [newcomer]);
    await db.exec(migration);
    assert.equal(
      (await db.query("SELECT count(*)::integer n FROM profiles WHERE id=$1", [newcomer])).rows[0]
        .n,
      1,
    );
    assert.equal(
      (await db.query("SELECT username FROM profiles WHERE id=$1", [alice])).rows[0].username,
      "alice",
    );
    await db.exec(
      await readFile(new URL("../supabase/verify_architecture.sql", import.meta.url), "utf8"),
    );
  } finally {
    await db.close();
  }
});
await test("automatic username collisions are retried without overwriting existing names", async () => {
  const db = await baseline();
  try {
    const collision = (
      await db.query("SELECT 'user_' || left(md5($1 || ':0'),19) AS username", [newcomer])
    ).rows[0].username;
    await db.query("UPDATE profiles SET username=$1 WHERE id=$2", [collision, bob]);
    await db.exec(migration);
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [newcomer]);
    assert.notEqual(
      (await db.query("SELECT username FROM profiles WHERE id=$1", [newcomer])).rows[0].username,
      collision,
    );
    assert.equal(
      (await db.query("SELECT username FROM profiles WHERE id=$1", [bob])).rows[0].username,
      collision,
    );
  } finally {
    await db.close();
  }
});
await test("existing bookmark uniqueness is retained rather than creating a parallel constraint", async () => {
  const db = await baseline();
  try {
    await db.exec(
      "CREATE TABLE saved_theses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,thesis_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),CONSTRAINT existing_saved_pair UNIQUE(thesis_id,user_id))",
    );
    await db.exec(migration);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::integer n FROM pg_constraint WHERE conrelid='saved_theses'::regclass AND contype='u'",
        )
      ).rows[0].n,
      1,
    );
    await db.exec(
      await readFile(new URL("../supabase/verify_architecture.sql", import.meta.url), "utf8"),
    );
  } finally {
    await db.close();
  }
});

await test("privileged resolutions still synchronize status without rewriting originals", async () => {
  const db = await baseline();
  try {
    await db.exec(migration);
    await db.query("UPDATE theses SET resolved_at=now(),resolution='Verified result' WHERE id=$1", [
      thesis,
    ]);
    const row = (await db.query("SELECT status,headline FROM theses WHERE id=$1", [thesis]))
      .rows[0];
    assert.equal(row.status, "resolved");
    assert.equal(row.headline, "Existing thesis headline");
    await rejectsCode(
      () => db.query("UPDATE theses SET status='published' WHERE id=$1", [thesis]),
      "P0001",
    );
  } finally {
    await db.close();
  }
});
