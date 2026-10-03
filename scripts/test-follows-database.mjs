import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const root = new URL("../supabase/", import.meta.url);
const names = await readdir(new URL("migrations/", root));
const migration = await readFile(
  new URL(`migrations/${names.find((n) => n.endsWith("_discovery_follows.sql"))}`, root),
  "utf8",
);
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
async function setup() {
  const db = new PGlite();
  await db.exec(await readFile(new URL("tests/fixtures/stage-b.sql", root), "utf8"));
  await db.exec(
    await readFile(
      new URL(
        `migrations/${names.find((n) => n.endsWith("_complete_thesis_architecture.sql"))}`,
        root,
      ),
      "utf8",
    ),
  );
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
  return db;
}
async function role(db, who, id, fn) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${who}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [id ?? ""]);
    return await fn();
  } finally {
    await db.exec("ROLLBACK");
  }
}
await test("Follow database permissions and counts", async (t) => {
  const db = await setup();
  try {
    const before = (await db.query("SELECT * FROM profiles ORDER BY id")).rows;
    await db.exec(migration);
    await t.test("preserves existing profiles", async () =>
      assert.deepEqual((await db.query("SELECT * FROM profiles ORDER BY id")).rows, before),
    );
    await t.test("owner follows once and duplicate requests are idempotent", () =>
      role(db, "authenticated", alice, async () => {
        await db.query(
          "INSERT INTO profile_follows(follower_id,following_id,created_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [alice, bob, "2000-01-01"],
        );
        await db.query(
          "INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [alice, bob],
        );
        const rows = (await db.query("SELECT * FROM profile_follows")).rows;
        assert.equal(rows.length, 1);
        assert.ok(new Date(rows[0].created_at).getFullYear() > 2000);
        assert.equal(
          Number(
            (await db.query("SELECT * FROM thesis_follow_counts($1)", [bob])).rows[0].followers,
          ),
          1,
        );
        assert.equal(
          Number(
            (await db.query("SELECT * FROM thesis_follow_counts($1)", [alice])).rows[0].following,
          ),
          1,
        );
        assert.equal(
          (await db.query("DELETE FROM profile_follows WHERE follower_id=$1 RETURNING *", [alice]))
            .rows.length,
          1,
        );
      }),
    );
    await db.query("INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)", [
      alice,
      bob,
    ]);
    await t.test("public counts and relationships readable without login", () =>
      role(db, "anon", null, async () => {
        assert.equal((await db.query("SELECT * FROM profile_follows")).rows.length, 1);
        assert.equal(
          Number(
            (await db.query("SELECT * FROM thesis_follow_counts($1)", [bob])).rows[0].followers,
          ),
          1,
        );
      }),
    );
    await t.test("other accounts cannot remove a follow", () =>
      role(db, "authenticated", bob, async () =>
        assert.equal((await db.query("DELETE FROM profile_follows RETURNING *")).rows.length, 0),
      ),
    );
    for (const [label, who, id, sql, args, code] of [
      [
        "anonymous inserts denied",
        "anon",
        null,
        "INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)",
        [bob, alice],
        "42501",
      ],
      [
        "impersonation denied",
        "authenticated",
        bob,
        "INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)",
        [alice, bob],
        "42501",
      ],
      [
        "self follow denied",
        "authenticated",
        alice,
        "INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$1)",
        [alice],
        "42501",
      ],
      [
        "missing target denied",
        "authenticated",
        alice,
        "INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)",
        [alice, "33333333-3333-4333-8333-333333333333"],
        "23503",
      ],
      [
        "updates denied",
        "authenticated",
        alice,
        "UPDATE profile_follows SET following_id=$1",
        [alice],
        "42501",
      ],
      ["truncate denied", "authenticated", alice, "TRUNCATE profile_follows", [], "42501"],
    ])
      await t.test(label, async () =>
        assert.rejects(
          () => role(db, who, id, () => db.query(sql, args)),
          (e) => e.code === code,
        ),
      );
    await t.test("verification script passes", async () =>
      db.exec(await readFile(new URL("verify_discovery_follows.sql", root), "utf8")),
    );
  } finally {
    await db.close();
  }
});
await test("existing social implementation aborts without replacing data", async () => {
  const db = await setup();
  try {
    await db.exec(
      "CREATE TABLE public.follows(value text); INSERT INTO public.follows VALUES('preserve me')",
    );
    await assert.rejects(() => db.exec(migration), /Existing social table/);
    await db.exec("ROLLBACK");
    assert.equal((await db.query("SELECT value FROM follows")).rows[0].value, "preserve me");
    assert.equal(
      (await db.query("SELECT to_regclass('public.profile_follows') t")).rows[0].t,
      null,
    );
  } finally {
    await db.close();
  }
});
