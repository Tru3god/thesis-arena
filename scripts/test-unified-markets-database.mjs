import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const user = "11111111-1111-4111-8111-111111111111";
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  for (const file of [
    "20261003190542_complete_thesis_architecture.sql",
    "20261003232044_token_tracking.sql",
  ])
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [user]);
  const insert = (ref) =>
    db.query(
      "INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,market_identity) VALUES($1,'Jupiter','JUP','Bullish','An actual prediction',repeat('r',60),7,'1 month',repeat('i',20),$2) RETURNING *",
      [user, ref],
    );
  const legacy = (
    await db.query(
      "INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,'Jupiter','JUP','Bullish','An actual prediction',repeat('r',60),7,'1 month',repeat('i',20)) RETURNING *",
      [user],
    )
  ).rows[0];
  await db.exec(await readFile("supabase/migrations/20261005003828_unified_markets.sql", "utf8"));
  const preserved = (await db.query("SELECT * FROM theses WHERE id=$1", [legacy.id])).rows[0];
  assert.equal(preserved.market_baseline, null);
  delete preserved.market_baseline;
  assert.equal(preserved.market_identity, null);
  delete preserved.market_identity;
  assert.deepEqual(preserved, legacy);
  const ref = { network: "solana", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" };
  const row = (await insert(ref)).rows[0];
  assert.deepEqual(row.market_identity, ref);
  for (const bad of [
    {},
    { network: "solana", address: null },
    { network: "solana", address: "bad" },
    { network: "evil", address: ref.address },
    { ...ref, extra: true },
  ])
    await assert.rejects(insert(bad));
  await assert.rejects(db.query("UPDATE theses SET market_identity=NULL WHERE id=$1", [row.id]));
  await assert.rejects(
    db.query("UPDATE theses SET market_baseline=$1 WHERE id=$2", [{ price: 100 }, row.id]),
  );
  await assert.rejects(
    db.query("UPDATE theses SET market_token_id='jupiter' WHERE id=$1", [row.id]),
  );
  const rls = (
    await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.theses'::regclass")
  ).rows[0];
  assert.equal(rls.relrowsecurity, true);
  const permissions = (
    await db.query(
      "SELECT has_function_privilege('anon','thesis_private.protect_market_snapshot()','EXECUTE') AS anon, has_function_privilege('authenticated','thesis_private.protect_market_snapshot()','EXECUTE') AS authenticated",
    )
  ).rows[0];
  assert.deepEqual(permissions, { anon: false, authenticated: false });
  await db.exec("BEGIN;SET LOCAL ROLE authenticated");
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
  await assert.rejects(
    db.query("UPDATE theses SET market_baseline=$1 WHERE id=$2", [{ price: 100 }, row.id]),
  );
  await db.exec("ROLLBACK");
  console.log(
    "Unified market migration: legacy preservation, identity validation, immutability and RLS passed.",
  );
} finally {
  await db.close();
}
