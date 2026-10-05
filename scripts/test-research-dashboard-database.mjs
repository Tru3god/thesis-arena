import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222";
async function as(user, fn, role = user ? "authenticated" : "anon") {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const r = await fn();
    await db.exec("COMMIT");
    return r;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  const files = await readdir("supabase/migrations");
  const apply = async (suffix) =>
    db.exec(await readFile("supabase/migrations/" + files.find((x) => x.endsWith(suffix)), "utf8"));
  await apply("_complete_thesis_architecture.sql");
  await db.query("INSERT INTO auth.users(id)VALUES($1),($2)", [alice, bob]);
  const make = async (user, demo = false) =>
    (
      await db.query(
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,is_demo)VALUES($1,'Solana','SOL','Bullish','A researched prediction',repeat('r',50),7,'1 month','Original price criteria',$2) RETURNING *`,
        [user, demo],
      )
    ).rows[0];
  const a = await make(alice),
    b = await make(bob),
    demo = await make(alice, true);
  const before = (await db.query("SELECT * FROM profiles WHERE id=$1", [alice])).rows[0];
  await apply("_unique_thesis_views.sql");
  const preflight = (
    await db.query(await readFile("supabase/check_research_dashboard.sql", "utf8"))
  ).rows[0];
  for (const [name, result] of Object.entries(preflight))
    if (name !== "database_name") assert.equal(result, true, name);
  await as(alice, () => db.query("SELECT record_thesis_view($1)", [a.id]));
  await as(bob, () => db.query("SELECT record_thesis_view($1)", [a.id]));
  await as(bob, () =>
    db.query("INSERT INTO thesis_votes(thesis_id,user_id,side)VALUES($1,$2,'agree')", [a.id, bob]),
  );
  await apply("_research_dashboard.sql");
  assert.deepEqual((await db.query("SELECT * FROM theses WHERE id=$1", [a.id])).rows[0], a);
  const after = (await db.query("SELECT * FROM profiles WHERE id=$1", [alice])).rows[0];
  assert.equal(after.research_label, null);
  delete after.research_label;
  assert.deepEqual(after, before);
  assert.deepEqual(
    (await as(null, () => db.query("SELECT * FROM research_portfolio_metrics($1)", [alice])))
      .rows[0],
    { views: 2, agrees: 1 },
  );
  await as(alice, () =>
    db.query("INSERT INTO profile_featured_theses(user_id,thesis_id)VALUES($1,$2)", [alice, a.id]),
  );
  await assert.rejects(
    as(alice, () =>
      db.query("UPDATE profile_featured_theses SET thesis_id=$1 WHERE user_id=$2", [b.id, alice]),
    ),
    /own published/,
  );
  await assert.rejects(
    as(alice, () =>
      db.query("UPDATE profile_featured_theses SET thesis_id=$1 WHERE user_id=$2", [
        demo.id,
        alice,
      ]),
    ),
    /own published/,
  );
  assert.equal(
    (
      await as(bob, () =>
        db.query("DELETE FROM profile_featured_theses WHERE user_id=$1 RETURNING *", [alice]),
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (await as(null, () => db.query("SELECT * FROM profile_featured_theses"))).rows.length,
    1,
  );
  const draft = (
    await as(alice, () =>
      db.query(
        "INSERT INTO thesis_drafts(user_id,body,created_at,updated_at)VALUES($1,$2,'2000-01-01','2000-01-01')RETURNING *",
        [alice, { headline: "Private idea", reasoning: "Unfinished" }],
      ),
    )
  ).rows[0];
  assert.ok(draft.created_at.getUTCFullYear() > 2000);
  assert.equal(draft.created_at.getTime(), draft.updated_at.getTime());
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM thesis_drafts")),
    /permission denied/,
  );
  assert.equal((await as(bob, () => db.query("SELECT * FROM thesis_drafts"))).rows.length, 0);
  assert.equal(
    (
      await as(bob, () =>
        db.query("UPDATE thesis_drafts SET body='{}' WHERE id=$1 RETURNING *", [draft.id]),
      )
    ).rows.length,
    0,
  );
  await assert.rejects(
    as(bob, () => db.query("INSERT INTO thesis_drafts(user_id,body)VALUES($1,'{}')", [alice])),
    /row-level security/,
  );
  await assert.rejects(
    as(alice, () => db.query("UPDATE thesis_drafts SET user_id=$1 WHERE id=$2", [bob, draft.id])),
    /identity/,
  );
  await assert.rejects(
    as(alice, () =>
      db.query("INSERT INTO thesis_drafts(user_id,body)VALUES($1,$2)", [
        alice,
        { body: "a".repeat(20001) },
      ]),
    ),
    /check constraint/,
  );
  const collection = (
    await as(alice, () =>
      db.query(
        "INSERT INTO research_collections(user_id,title)VALUES($1,'Research collection')RETURNING *",
        [alice],
      ),
    )
  ).rows[0];
  await as(alice, () =>
    db.query("INSERT INTO research_collection_items(collection_id,thesis_id)VALUES($1,$2)", [
      collection.id,
      b.id,
    ]),
  );
  assert.equal(
    (await as(null, () => db.query("SELECT * FROM research_collections"))).rows.length,
    0,
  );
  assert.equal(
    (await as(bob, () => db.query("SELECT * FROM research_collection_items"))).rows.length,
    0,
  );
  await assert.rejects(
    as(bob, () =>
      db.query("INSERT INTO research_collection_items(collection_id,thesis_id)VALUES($1,$2)", [
        collection.id,
        a.id,
      ]),
    ),
    /row-level security/,
  );
  await as(alice, () =>
    db.query("UPDATE research_collections SET is_public=true WHERE id=$1", [collection.id]),
  );
  assert.equal(
    (await as(null, () => db.query("SELECT * FROM research_collection_items"))).rows.length,
    1,
  );
  await assert.rejects(
    as(alice, () =>
      db.query("INSERT INTO research_collection_items(collection_id,thesis_id)VALUES($1,$2)", [
        collection.id,
        demo.id,
      ]),
    ),
    /row-level security/,
  );
  await as(alice, () =>
    db.query(
      "INSERT INTO research_collection_items(collection_id,thesis_id)VALUES($1,$2)ON CONFLICT DO NOTHING",
      [collection.id, b.id],
    ),
  );
  assert.equal((await db.query("SELECT * FROM research_collection_items")).rows.length, 1);
  await as(alice, () =>
    db.query("INSERT INTO saved_theses(user_id,thesis_id)VALUES($1,$2)", [alice, b.id]),
  );
  await as(alice, () =>
    db.query(
      "INSERT INTO thesis_updates(thesis_id,author_id,body)VALUES($1,$2,'A real research update')",
      [a.id, alice],
    ),
  );
  const pub = (await as(null, () => db.query("SELECT * FROM research_activity($1)", [alice]))).rows;
  assert.deepEqual(pub.map((x) => x.kind).sort(), ["published", "updated"]);
  const priv = (
    await as(alice, () => db.query("SELECT * FROM research_activity($1,true)", [alice]))
  ).rows;
  assert.deepEqual(priv.map((x) => x.kind).sort(), ["published", "saved", "updated"]);
  await assert.rejects(
    as(bob, () => db.query("SELECT * FROM research_activity($1,true)", [alice])),
    /account owner/,
  );
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM research_activity($1,true)", [alice])),
    /account owner/,
  );
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM research_activity($1,false,-1)", [alice])),
    /Invalid/,
  );
  await as(alice, () => db.query("DELETE FROM research_collections WHERE id=$1", [collection.id]));
  assert.equal((await db.query("SELECT * FROM research_collection_items")).rows.length, 0);
  assert.deepEqual((await db.query("SELECT * FROM theses WHERE id=$1", [b.id])).rows[0], b);
  await as(alice, () => db.query("DELETE FROM thesis_drafts WHERE id=$1", [draft.id]));
  assert.equal((await db.query("SELECT * FROM thesis_drafts")).rows.length, 0);
  const verification = (
    await db.query(await readFile("supabase/verify_research_dashboard.sql", "utf8"))
  ).rows[0];
  for (const [name, result] of Object.entries(verification)) assert.equal(result, true, name);
  console.log(
    "Research dashboard SQL: preserved Stage B rows, real aggregates, private drafts, server timestamps, owner-only featured thesis, private/public collections, deduplication and private/public activity verified.",
  );
} finally {
  await db.close();
}
