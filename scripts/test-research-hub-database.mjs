import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const request = "33333333-3333-4333-8333-333333333333";
async function as(user, sql, args = [], role = user ? "authenticated" : "anon") {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const result = await db.query(sql, args);
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  const filename = (await readdir("supabase/migrations")).find((file) =>
    file.endsWith("_research_hub_drafts.sql"),
  );
  assert(filename);
  await db.exec(await readFile(`supabase/migrations/${filename}`, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES ($1),($2)", [alice, bob]);
  await db.query(
    "INSERT INTO profiles(id,username,display_name) VALUES ($1,'alice','Alice'),($2,'bob','Bob')",
    [alice, bob],
  );
  const insert = `INSERT INTO research_request_drafts (id,user_id,kind,title,brief,deliverables,judging_criteria,budget_atomic,winner_count,deadline,result_visibility)
    VALUES ($1,$2,'bounty','Research Solana','Compare validator economics','A source-backed report','Evidence quality, including contrary findings',100000000,3,now()+interval '30 days','public') RETURNING *`;
  await assert.rejects(as(alice, insert, [request, bob]), /row-level security/);
  const created = (await as(alice, insert, [request, alice])).rows[0];
  assert.equal(created.status, "draft");
  assert.equal(created.revision, 1);
  assert(created.created_at);
  assert(created.updated_at);
  await assert.rejects(as(alice, insert, [request, alice]), /duplicate key/);
  assert.equal((await as(bob, "SELECT * FROM research_request_drafts")).rows.length, 0);
  await assert.rejects(as(null, "SELECT * FROM research_request_drafts"), /permission denied/);
  assert.equal(
    (
      await as(bob, "UPDATE research_request_drafts SET title='Stolen' WHERE id=$1 RETURNING id", [
        request,
      ])
    ).rows.length,
    0,
  );
  assert.equal(
    (await as(bob, "DELETE FROM research_request_drafts WHERE id=$1 RETURNING id", [request])).rows
      .length,
    0,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET user_id=$1 WHERE id=$2", [bob, request]),
    /permission denied/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET status='funded' WHERE id=$1", [request]),
    /permission denied/,
  );
  await assert.rejects(
    as(
      alice,
      "UPDATE research_request_drafts SET created_at=now()-interval '10 days' WHERE id=$1",
      [request],
    ),
    /permission denied/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET revision=50 WHERE id=$1", [request]),
    /permission denied/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET winner_count=51 WHERE id=$1", [request]),
    /check constraint/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET kind='commission' WHERE id=$1", [request]),
    /check constraint/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET deadline=now()-interval '1 day' WHERE id=$1", [
      request,
    ]),
    /future deadline/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET deadline=now()+interval '3 years' WHERE id=$1", [
      request,
    ]),
    /future deadline/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET budget_atomic=0 WHERE id=$1", [request]),
    /check constraint/,
  );
  await assert.rejects(
    as(alice, "UPDATE research_request_drafts SET title='  ' WHERE id=$1", [request]),
    /check constraint/,
  );
  const edit = (
    await as(
      alice,
      "UPDATE research_request_drafts SET title='Revised' WHERE id=$1 AND revision=1 RETURNING *",
      [request],
    )
  ).rows[0];
  assert.equal(edit.revision, 2);
  assert.equal(
    (
      await as(
        alice,
        "UPDATE research_request_drafts SET title='Stale overwrite' WHERE id=$1 AND revision=1 RETURNING id",
        [request],
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await as(
        alice,
        "DELETE FROM research_request_drafts WHERE id=$1 AND revision=1 RETURNING id",
        [request],
      )
    ).rows.length,
    0,
  );
  await assert.rejects(
    db.query("UPDATE research_request_drafts SET status='open' WHERE id=$1", [request]),
    /identity cannot change/,
  );
  assert.equal(
    (
      await as(
        alice,
        "DELETE FROM research_request_drafts WHERE id=$1 AND revision=2 RETURNING id",
        [request],
      )
    ).rows.length,
    1,
  );
  assert.equal((await db.query("SELECT count(*) AS n FROM theses")).rows[0].n, 0);
  console.log(
    "Research Hub database checks passed: private drafts, RLS, multi-winner limits, immutable identity, revisions and funding gate.",
  );
} finally {
  await db.close();
}
