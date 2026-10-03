import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const migrations = new URL("../supabase/migrations/", import.meta.url);
const names = await readdir(migrations);
const readMigration = async (suffix) =>
  readFile(
    new URL(
      names.find((n) => n.endsWith(suffix)),
      migrations,
    ),
    "utf8",
  );
const migration = await readMigration("_prediction_resolution.sql");
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222",
  carol = "33333333-3333-4333-8333-333333333333";
let db;
async function as(user, fn, { persist = false, anonymous = false } = {}) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${anonymous ? "anon" : "authenticated"}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const r = await fn();
    await db.exec(persist ? "COMMIT" : "ROLLBACK");
    return r;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
async function thesis({ target = "100", demo = false, deadline = true } = {}) {
  const r = await db.query(
    `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,is_demo,expires_at) VALUES($1,'Bitcoin','BTC','Bullish','A measurable prediction',repeat('r',60),7,'12 months',$2,repeat('i',20),$3,CASE WHEN $4 THEN now()+interval '12 months' ELSE NULL END) RETURNING id`,
    [alice, target, demo, deadline],
  );
  return r.rows[0].id;
}
async function claim(id, user = alice) {
  return as(
    user,
    async () => {
      const r = await db.query(
        `INSERT INTO thesis_resolution_requests(thesis_id,author_id,claimed_outcome,explanation,evidence_url,created_at) VALUES($1,$2,'correct',repeat('explanation ',6),'https://example.com/evidence','2000-01-01') RETURNING *`,
        [id, user],
      );
      return r.rows[0];
    },
    { persist: true },
  );
}
async function review(
  id,
  {
    user = bob,
    decision = "approved",
    outcome = "correct",
    eligible = true,
    source = "https://example.com/review",
    persist = true,
  } = {},
) {
  return as(
    user,
    () =>
      db.query("SELECT thesis_review_resolution($1,$2,$3,$4,$5,$6)", [
        id,
        decision,
        outcome,
        "Original criteria and independent evidence reviewed carefully.",
        source,
        eligible,
      ]),
    { persist },
  );
}
await test("Independent prediction resolution SQL", async (t) => {
  db = new PGlite();
  try {
    await db.exec(
      await readFile(new URL("../supabase/tests/fixtures/stage-b.sql", import.meta.url), "utf8"),
    );
    await db.exec(
      `CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`,
    );
    await db.exec(await readMigration("_complete_thesis_architecture.sql"));
    await db.exec(await readMigration("_public_profiles.sql"));
    await db.query("INSERT INTO auth.users(id) VALUES($1),($2),($3)", [alice, bob, carol]);
    const existing = await thesis();
    const before = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
    const legacy = await thesis();
    await db.query(
      "UPDATE theses SET resolved_at=now(),prediction_outcome='correct',resolution_verified_at=now(),resolution_source='https://example.com/legacy' WHERE id=$1",
      [legacy],
    );
    await db.exec(
      await readFile(new URL("../supabase/inspect_resolution.sql", import.meta.url), "utf8"),
    );
    // Supabase installations may grant anon directly via ALTER DEFAULT PRIVILEGES.
    // Revoking PUBLIC alone does not remove that independent explicit grant.
    await db.exec(
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated",
    );
    await db.exec(migration);
    await t.test("explicit anon defaults reproduce the deployed verification failure", async () => {
      assert.equal(
        (
          await db.query(
            "SELECT has_function_privilege('anon','public.thesis_can_review()','EXECUTE') AS allowed",
          )
        ).rows[0].allowed,
        true,
      );
      await assert.rejects(
        async () => db.exec(await readFileSyncEquivalent()),
        /Anonymous review access/,
      );
    });
    await db.exec(await readMigration("_restrict_resolution_function_grants.sql"));
    await db.exec(await readMigration("_token_tracking.sql"));
    await t.test("grant repair is repeatable and preserves unrelated public RPCs", async () => {
      await db.exec(await readMigration("_restrict_resolution_function_grants.sql"));
      assert.equal(
        (
          await db.query(
            "SELECT has_function_privilege('anon','public.thesis_profile_stats(uuid)','EXECUTE') AS allowed",
          )
        ).rows[0].allowed,
        true,
      );
      await assert.rejects(
        () => as(null, () => db.query("SELECT thesis_can_review()"), { anonymous: true }),
        (e) => e.code === "42501",
      );
    });
    await t.test("catalog verification passes", async () =>
      db.exec(await readFileSyncEquivalent()),
    );
    await t.test("existing originals and legacy accuracy are preserved", async () => {
      const after = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
      for (const k of Object.keys(before)) assert.deepEqual(after[k], before[k]);
      const s = (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0];
      assert.equal(Number(s.eligible), 1);
      assert.equal(Number(s.correct), 1);
    });
    await t.test("conflicting workflow stops rather than replacing data", async () => {
      await assert.rejects(() => db.exec(migration), /Existing resolution workflow/);
      await db.exec("ROLLBACK");
      assert.equal((await db.query("SELECT count(*) n FROM theses")).rows[0].n, 2);
    });
    const request = await claim(existing);
    await t.test("claims use server time and remain unverified", async () => {
      assert.ok(new Date(request.created_at) > new Date("2020-01-01"));
      const row = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
      assert.equal(row.resolved_at, null);
      assert.equal(
        Number(
          (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0].eligible,
        ),
        1,
      );
    });
    await t.test("public audit read does not expose reviewer membership", async () => {
      await as(
        null,
        async () =>
          assert.equal((await db.query("SELECT * FROM thesis_resolution_requests")).rows.length, 1),
        { anonymous: true },
      );
      await assert.rejects(
        () => as(alice, () => db.query("SELECT * FROM thesis_private.resolution_reviewers")),
        (e) => e.code === "42501",
      );
      await assert.rejects(
        () =>
          as(alice, () =>
            db.query("INSERT INTO thesis_private.resolution_reviewers VALUES($1,now())", [alice]),
          ),
        (e) => e.code === "42501",
      );
    });
    await t.test("anonymous claims and approvals are forbidden", async () => {
      await assert.rejects(
        () =>
          as(
            null,
            () =>
              db.query(
                "INSERT INTO thesis_resolution_requests(thesis_id,author_id,claimed_outcome,explanation,evidence_url) VALUES($1,$2,'correct',repeat('x',60),'https://example.com')",
                [existing, alice],
              ),
            { anonymous: true },
          ),
        (e) => e.code === "42501",
      );
      await assert.rejects(
        () =>
          as(
            null,
            () =>
              db.query("SELECT thesis_review_resolution($1,$2,$3,$4,$5,$6)", [
                request.id,
                "approved",
                "correct",
                "x".repeat(60),
                "https://example.com",
                true,
              ]),
            { anonymous: true },
          ),
        (e) => e.code === "42501",
      );
    });
    await t.test(
      "cross-account claims, resolved theses and demos cannot be submitted",
      async () => {
        await assert.rejects(
          () => claim(existing, bob),
          (e) => e.code === "42501",
        );
        await assert.rejects(
          () => claim(legacy),
          (e) => e.code === "42501",
        );
        const demo = await thesis({ demo: true });
        await assert.rejects(
          () => claim(demo),
          (e) => e.code === "42501",
        );
      },
    );
    await t.test("one pending request per thesis is enforced", () =>
      assert.rejects(
        () => claim(existing),
        (e) => e.code === "23505",
      ),
    );
    await t.test("clients cannot overwrite originals or audit records", async () => {
      for (const sql of [
        "UPDATE theses SET prediction_outcome='correct' WHERE id=$1",
        "UPDATE thesis_resolution_requests SET status='approved' WHERE id=$1",
        "DELETE FROM thesis_resolution_requests WHERE id=$1",
      ]) {
        await assert.rejects(
          () =>
            as(alice, () => db.query(sql, [sql.includes("UPDATE theses") ? existing : request.id])),
          (e) => e.code === "42501",
        );
      }
      await assert.rejects(
        () =>
          db.query("UPDATE theses SET headline=$1 WHERE id=$2", [
            "Changed published criteria",
            existing,
          ]),
        /immutable/,
      );
    });
    await t.test("non-reviewers cannot finalize outcomes", () =>
      assert.rejects(
        () => review(request.id, { user: carol }),
        (e) => e.code === "42501",
      ),
    );
    await db.query("INSERT INTO thesis_private.resolution_reviewers(user_id) VALUES($1),($2)", [
      alice,
      bob,
    ]);
    await t.test("designation cannot bypass the self-review prohibition", () =>
      assert.rejects(
        () => review(request.id, { user: alice }),
        (e) => e.code === "42501",
      ),
    );
    await t.test("invalid source and void accuracy eligibility abort atomically", async () => {
      await assert.rejects(() => review(request.id, { source: "http://example.com" }), /HTTPS/);
      await assert.rejects(() => review(request.id, { outcome: "void" }), /not eligible/);
      assert.equal(
        (await db.query("SELECT status FROM thesis_resolution_requests WHERE id=$1", [request.id]))
          .rows[0].status,
        "pending",
      );
      assert.equal(
        (await db.query("SELECT resolved_at FROM theses WHERE id=$1", [existing])).rows[0]
          .resolved_at,
        null,
      );
    });
    await review(request.id);
    await t.test(
      "independent approval changes only resolution metadata and real accuracy",
      async () => {
        const after = (await db.query("SELECT * FROM theses WHERE id=$1", [existing])).rows[0];
        for (const k of [
          "headline",
          "reasoning",
          "target",
          "target_price",
          "invalidation",
          "author_id",
          "author_handle",
          "created_at",
          "expires_at",
        ])
          assert.deepEqual(after[k], before[k]);
        assert.equal(after.status, "resolved");
        assert.equal(after.resolution_accuracy_eligible, true);
        const s = (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0];
        assert.equal(Number(s.eligible), 2);
        assert.equal(Number(s.correct), 2);
        assert.equal(
          (
            await db.query("SELECT reviewed_by FROM thesis_resolution_requests WHERE id=$1", [
              request.id,
            ])
          ).rows[0].reviewed_by,
          bob,
        );
      },
    );
    await t.test("repeat decisions and completed audit edits are rejected", async () => {
      await assert.rejects(() => review(request.id), /already been reviewed/);
      await assert.rejects(
        () =>
          db.query(
            "UPDATE thesis_resolution_requests SET review_notes=repeat('x',60) WHERE id=$1",
            [request.id],
          ),
        /immutable/,
      );
      await assert.rejects(
        () => db.query("DELETE FROM thesis_resolution_requests WHERE id=$1", [request.id]),
        /cannot be deleted/,
      );
    });
    const incorrect = await claim(await thesis());
    await review(incorrect.id, { outcome: "incorrect" });
    const ambiguous = await claim(await thesis());
    await review(ambiguous.id, { eligible: false });
    const voided = await claim(await thesis());
    await review(voided.id, { outcome: "void", eligible: false });
    const noTarget = await claim(await thesis({ target: null }));
    await assert.rejects(() => review(noTarget.id), /not eligible/);
    await review(noTarget.id, { eligible: false });
    await t.test(
      "only eligible correct/incorrect verified results enter the denominator",
      async () => {
        const s = (await db.query("SELECT * FROM thesis_profile_stats($1)", [alice])).rows[0];
        assert.equal(Number(s.resolved), 6);
        assert.equal(Number(s.eligible), 3);
        assert.equal(Number(s.correct), 2);
      },
    );
    const rejectedThesis = await thesis(),
      rejected = await claim(rejectedThesis);
    await review(rejected.id, { decision: "rejected" });
    await t.test(
      "rejection retains history and permits a new claim without resolving",
      async () => {
        assert.equal(
          (await db.query("SELECT resolved_at FROM theses WHERE id=$1", [rejectedThesis])).rows[0]
            .resolved_at,
          null,
        );
        const retry = await claim(rejectedThesis);
        assert.notEqual(retry.id, rejected.id);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int n FROM thesis_resolution_requests WHERE thesis_id=$1",
              [rejectedThesis],
            )
          ).rows[0].n,
          2,
        );
      },
    );
    await t.test("reviewer revocation blocks finalization and retains audit history", async () => {
      await db.query("DELETE FROM thesis_private.resolution_reviewers WHERE user_id=$1", [bob]);
      const pending = (
        await db.query("SELECT id FROM thesis_resolution_requests WHERE status='pending'")
      ).rows[0];
      await assert.rejects(
        () => review(pending.id),
        (e) => e.code === "42501",
      );
      assert.equal(
        (
          await db.query("SELECT reviewed_by FROM thesis_resolution_requests WHERE id=$1", [
            request.id,
          ])
        ).rows[0].reviewed_by,
        bob,
      );
    });
  } finally {
    await db.close();
  }
});
async function readFileSyncEquivalent() {
  return readFile(new URL("../supabase/verify_resolution.sql", import.meta.url), "utf8");
}
