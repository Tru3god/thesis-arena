import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222";
const anonymous = "44444444-4444-4444-8444-444444444444";
async function as(user, action, role = user ? "authenticated" : "anon") {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const result = await action();
    await db.exec("COMMIT");
    return result;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
const record = (id, viewer = null) =>
  db.query("SELECT public.record_thesis_view($1,$2) AS count", [id, viewer]);
const totals = (ids) => db.query("SELECT * FROM public.thesis_view_totals($1)", [ids]);
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  const files = await readdir("supabase/migrations");
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((x) => x.endsWith("_complete_thesis_architecture.sql")),
      "utf8",
    ),
  );
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
  const insert = async (demo = false) =>
    (
      await db.query(
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,is_demo) VALUES($1,'Jupiter','JUP','Bullish','A real prediction',repeat('r',50),7,'1 month','Original measurable criteria',$2) RETURNING *`,
        [alice, demo],
      )
    ).rows[0];
  const thesis = await insert(),
    demo = await insert(true);
  const sql = await readFile(
    "supabase/migrations/" + files.find((x) => x.endsWith("_unique_thesis_views.sql")),
    "utf8",
  );
  await db.exec(sql);
  assert.deepEqual(
    (await db.query("SELECT * FROM theses WHERE id=$1", [thesis.id])).rows[0],
    thesis,
  );
  assert.equal((await as(null, () => totals([thesis.id, demo.id]))).rows[0].views, 0);
  assert.equal((await as(alice, () => record(thesis.id))).rows[0].count, 1);
  const first = (await db.query("SELECT * FROM thesis_views")).rows[0];
  assert.equal((await as(alice, () => record(thesis.id, alice))).rows[0].count, 1);
  assert.deepEqual((await db.query("SELECT * FROM thesis_views")).rows[0], first);
  assert.equal((await as(bob, () => record(thesis.id))).rows[0].count, 2);
  assert.equal((await as(null, () => record(thesis.id, anonymous))).rows[0].count, 3);
  assert.equal((await as(null, () => record(thesis.id, anonymous))).rows[0].count, 3);
  assert.equal((await as(null, () => totals([thesis.id]))).rows[0].views, 3);
  for (const user of [null, alice]) {
    for (const command of [
      "SELECT * FROM thesis_views",
      "DELETE FROM thesis_views",
      "TRUNCATE thesis_views",
      "UPDATE thesis_views SET viewer_id=gen_random_uuid()",
      `INSERT INTO thesis_views(thesis_id,viewer_id) VALUES('${thesis.id}',gen_random_uuid())`,
    ])
      await assert.rejects(
        as(user, () => db.exec(command)),
        /permission denied/,
      );
  }
  await assert.rejects(
    as(alice, () => record(thesis.id, bob)),
    /authenticated account/,
  );
  await assert.rejects(
    as(null, () => record(thesis.id, alice)),
    /anonymous viewer/,
  );
  await assert.rejects(
    as(null, () => record(thesis.id)),
    /anonymous viewer/,
  );
  await assert.rejects(
    as(null, () => record(thesis.id, "00000000-0000-0000-0000-000000000000")),
    /anonymous viewer/,
  );
  await assert.rejects(
    as(alice, () => record(demo.id)),
    /Published thesis not found/,
  );
  await assert.rejects(
    as(alice, () => record(crypto.randomUUID())),
    /Published thesis not found/,
  );
  await assert.rejects(
    as(null, () => totals(Array.from({ length: 101 }, () => thesis.id))),
    /at most 100/,
  );
  // The 31st distinct open in a minute is rejected; revisits still succeed.
  for (let i = 0; i < 29; i++) {
    const another = await insert();
    await as(alice, () => record(another.id));
  }
  const tooMany = await insert();
  await assert.rejects(
    as(alice, () => record(tooMany.id)),
    /rate limit/,
  );
  assert.equal((await as(alice, () => record(thesis.id))).rows[0].count, 3);
  await assert.rejects(db.exec(sql), /already exist/);
  await db.exec("ROLLBACK");
  assert.equal((await db.query("SELECT count(*) AS n FROM thesis_views")).rows[0].n, 32);
  console.log(
    "Unique views SQL: verified deduplication, timestamp preservation, private rows, auth identity, public totals, public-only writes, bounded reads and rate limiting.",
  );
} finally {
  await db.close();
}
