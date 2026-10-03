import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const migrations = new URL("../supabase/migrations/", import.meta.url);
const names = await readdir(migrations);
const original = await readFile(
  new URL(
    names.find((n) => n.endsWith("_complete_thesis_architecture.sql")),
    migrations,
  ),
  "utf8",
);
const profileMigration = await readFile(
  new URL(
    names.find((n) => n.endsWith("_public_profiles.sql")),
    migrations,
  ),
  "utf8",
);
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const path = `${alice}/picture.webp`;
async function role(db, who, user, fn) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${who}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    return await fn();
  } finally {
    await db.exec("ROLLBACK");
  }
}
async function setup(bucket = false) {
  const db = new PGlite();
  await db.exec(
    await readFile(new URL("../supabase/tests/fixtures/stage-b.sql", import.meta.url), "utf8"),
  );
  // Model Storage's documented metadata and RLS contract; object bytes are tested
  // separately through the real Storage API during the Lovable rollout.
  await db.exec(`CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text);
    CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;
    CREATE POLICY legacy_broad_storage ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);`);
  await db.exec(original);
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
  if (bucket)
    await db.exec(
      "INSERT INTO storage.buckets VALUES('thesis-avatars','thesis-avatars',false,NULL,NULL)",
    );
  return db;
}
async function publication(
  db,
  {
    resolved = false,
    outcome = null,
    verified = false,
    target = "100",
    demo = false,
    deadline = true,
    expired = false,
  } = {},
) {
  const r = await db.query(
    `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,is_demo,expires_at)
    VALUES($1,'Bitcoin','BTC','Bullish','A measurable thesis',repeat('r',60),7,'12 months',$2,repeat('i',20),$3,
      CASE WHEN $4 THEN now() + interval '12 months' ELSE NULL END) RETURNING id`,
    [alice, target, demo, deadline],
  );
  const id = r.rows[0].id;
  // Deadline is part of immutable publication content, so expired cases are
  // inserted with an already expired deadline through their own statement below.
  if (expired) throw new Error("Use expired fixture insert");
  if (resolved)
    await db.query(
      `UPDATE theses SET resolved_at=now(),resolution='Reviewed against stated criteria',prediction_outcome=$2,
    resolution_verified_at=CASE WHEN $3 THEN now() ELSE NULL END,resolution_source=CASE WHEN $3 THEN 'https://example.com/verified' ELSE NULL END WHERE id=$1`,
      [id, outcome, verified],
    );
  return id;
}
await test("Public profile and avatar SQL", async (t) => {
  const db = await setup();
  try {
    const existing = await publication(db);
    const before = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
    await db.exec(profileMigration);
    await t.test("deployment verification script succeeds", async () => {
      await db.exec(
        await readFile(new URL("../supabase/verify_profiles.sql", import.meta.url), "utf8"),
      );
    });
    await t.test("preserves every existing thesis column", async () => {
      const after = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
      for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key]);
    });
    await t.test("public stats are available anonymously with a zero eligible denominator", () =>
      role(db, "anon", null, async () => {
        const row = (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0];
        assert.equal(Number(row.published), 1);
        assert.equal(Number(row.open), 1);
        assert.equal(Number(row.eligible), 0);
      }),
    );
    await publication(db, { resolved: true, outcome: "correct", verified: true });
    await publication(db, { resolved: true, outcome: "incorrect", verified: true });
    await publication(db, { resolved: true, outcome: "void", verified: true });
    await publication(db, { resolved: true, outcome: "correct" });
    await publication(db, { resolved: true, outcome: "correct", verified: true, target: null });
    await publication(db, { resolved: true, outcome: "correct", verified: true, deadline: false });
    await publication(db, { resolved: true, outcome: "correct", verified: true, demo: true });
    await db.query(
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,expires_at)
      VALUES($1,'Bitcoin','BTC','Bullish','An expired thesis',repeat('r',60),7,'12 months',repeat('i',20),now()-interval '1 day')`,
      [alice],
    );
    await t.test("accuracy excludes samples, void, unverified and unmeasurable resolutions", () =>
      role(db, "anon", null, async () => {
        const r = (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0];
        assert.equal(Number(r.published), 8);
        assert.equal(Number(r.open), 1);
        assert.equal(Number(r.resolved), 6);
        assert.equal(Number(r.expired), 1);
        assert.equal(Number(r.eligible), 2);
        assert.equal(Number(r.correct), 1);
      }),
    );
    await t.test("stats count the whole record beyond REST page limits", async () => {
      await db.query(
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation)
        SELECT $1,'Bitcoin','BTC','Bullish','Another published thesis',repeat('r',60),7,'12 months',repeat('i',20) FROM generate_series(1,1050)`,
        [bob],
      );
      const r = (await db.query("SELECT * FROM thesis_profile_stats($1)", [bob])).rows[0];
      assert.equal(Number(r.published), 1050);
    });
    await t.test("API users cannot self-certify predictions", async () => {
      await assert.rejects(
        () =>
          role(db, "authenticated", alice, () =>
            db.query(
              `INSERT INTO theses(user_id,asset_name,ticker,direction,headline,reasoning,conviction,time_horizon,invalidation,prediction_outcome)
      VALUES($1,'Bitcoin','BTC','bullish','A false resolution',repeat('r',60),7,'12 months',repeat('i',20),'correct')`,
              [alice],
            ),
          ),
        (e) => e.code === "42501",
      );
      await assert.rejects(
        () =>
          role(db, "authenticated", alice, () =>
            db.query("UPDATE theses SET prediction_outcome='correct' WHERE id=$1", [existing]),
          ),
        (e) => e.code === "42501",
      );
    });
    await t.test("username and biography edits remain owner-only and unique", () =>
      role(db, "authenticated", alice, async () => {
        const owned = await db.query(
          "UPDATE profiles SET username='alice_new',display_name='Alice New',bio='My biography' WHERE id=$1 RETURNING *",
          [alice],
        );
        assert.equal(owned.rows.length, 1);
        const other = await db.query("UPDATE profiles SET bio='Changed' WHERE id=$1 RETURNING *", [
          bob,
        ]);
        assert.equal(other.rows.length, 0);
      }),
    );
    await t.test("anonymous private saves are denied", async () => {
      await assert.rejects(
        () => role(db, "anon", null, () => db.query("SELECT * FROM saved_theses")),
        (e) => e.code === "42501",
      );
    });
    await db.query("INSERT INTO saved_theses(user_id,thesis_id) VALUES($1,$2)", [alice, existing]);
    await t.test("other accounts cannot see private saved feeds", () =>
      role(db, "authenticated", bob, async () =>
        assert.equal(
          (await db.query("SELECT * FROM saved_theses WHERE user_id=$1", [alice])).rows.length,
          0,
        ),
      ),
    );
    await t.test("avatar bucket is public and limits formats and size", async () => {
      const b = (await db.query("SELECT * FROM storage.buckets WHERE id='thesis-avatars'")).rows[0];
      assert.equal(b.public, true);
      assert.equal(Number(b.file_size_limit), 2097152);
      assert.deepEqual(b.allowed_mime_types, ["image/jpeg", "image/png", "image/webp"]);
    });
    await db.query(
      "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('thesis-avatars',$1,$2)",
      [path, alice],
    );
    await t.test("owner can upload, list, replace and remove their avatars", () =>
      role(db, "authenticated", alice, async () => {
        await db.query(
          "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('thesis-avatars',$1,$2)",
          [`${alice}/new.webp`, alice],
        );
        assert.equal((await db.query("SELECT * FROM storage.objects")).rows.length, 2);
        assert.equal(
          (
            await db.query("UPDATE storage.objects SET name=$1 WHERE name=$2 RETURNING *", [
              `${alice}/renamed.webp`,
              path,
            ])
          ).rows.length,
          1,
        );
        assert.equal((await db.query("DELETE FROM storage.objects RETURNING *")).rows.length, 2);
      }),
    );
    await t.test(
      "cross-account uploads fail even with existing broad permissive policies",
      async () => {
        await assert.rejects(
          () =>
            role(db, "authenticated", bob, () =>
              db.query(
                "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('thesis-avatars',$1,$2)",
                [`${alice}/stolen.webp`, bob],
              ),
            ),
          (e) => e.code === "42501",
        );
      },
    );
    await t.test("other accounts cannot list, replace or delete avatars", () =>
      role(db, "authenticated", bob, async () => {
        assert.equal((await db.query("SELECT * FROM storage.objects")).rows.length, 0);
        assert.equal(
          (await db.query("UPDATE storage.objects SET name='stolen' RETURNING *")).rows.length,
          0,
        );
        assert.equal((await db.query("DELETE FROM storage.objects RETURNING *")).rows.length, 0);
      }),
    );
    await t.test("avatars cannot be reassigned to another folder or owner", async () => {
      await assert.rejects(
        () =>
          role(db, "authenticated", alice, () =>
            db.query("UPDATE storage.objects SET name=$1", [`${bob}/stolen.webp`]),
          ),
        (e) => e.code === "42501",
      );
      await assert.rejects(
        () =>
          role(db, "authenticated", alice, () =>
            db.query("UPDATE storage.objects SET owner_id=$1", [bob]),
          ),
        (e) => e.code === "42501",
      );
    });
    await t.test("anonymous avatar upload and metadata listing are blocked", async () => {
      await role(db, "anon", null, async () =>
        assert.equal((await db.query("SELECT * FROM storage.objects")).rows.length, 0),
      );
      await assert.rejects(
        () =>
          role(db, "anon", null, () =>
            db.query(
              "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('thesis-avatars',$1,$2)",
              [path, alice],
            ),
          ),
        (e) => e.code === "42501",
      );
    });
    await db.exec(
      "INSERT INTO storage.buckets VALUES('other-bucket','other-bucket',false,NULL,NULL); INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('other-bucket','legacy-file',NULL)",
    );
    await t.test("other buckets retain their existing permissions", () =>
      role(db, "authenticated", bob, async () => {
        // Insert bucket as database owner before this test instead of this API role.
        assert.equal(
          (await db.query("SELECT * FROM storage.objects WHERE bucket_id='other-bucket'")).rows
            .length,
          1,
        );
      }),
    );
  } finally {
    await db.close();
  }
});
await test("conflicting pre-existing avatar configuration aborts without changing it", async () => {
  const db = await setup(true);
  try {
    await assert.rejects(() => db.exec(profileMigration), /different settings/);
    await db.exec("ROLLBACK");
    assert.equal(
      (await db.query("SELECT public FROM storage.buckets WHERE id='thesis-avatars'")).rows[0]
        .public,
      false,
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::integer n FROM information_schema.columns WHERE table_name='theses' AND column_name='prediction_outcome'",
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
});
