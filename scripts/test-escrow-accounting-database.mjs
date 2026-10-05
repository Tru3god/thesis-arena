import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite(),
  a = crypto.randomUUID(),
  b = crypto.randomUUID(),
  c = crypto.randomUUID();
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
  await db.exec(
    `CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text,metadata jsonb); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`,
  );
  const files = (await readdir("supabase/migrations")).sort();
  for (const name of files.filter(
    (x) =>
      x.endsWith(".sql") &&
      x < files.find((name) => name.endsWith("_escrow_accounting_foundation.sql")),
  ))
    await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2),($3)", [a, b, c]);
  const t = (
    await as(a, () =>
      db.query(
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,'Solana','SOL','Bullish','A researched prediction',repeat('r',50),7,'1 month','Original price criteria') RETURNING *`,
        [a],
      ),
    )
  ).rows[0];
  const v = crypto.randomUUID(),
    o = crypto.randomUUID();
  await as(a, () =>
    db.query("SELECT create_research_version($1,$2,'Notes',repeat('private',20),'{}')", [v, t.id]),
  );
  await as(a, () =>
    db.query("SELECT create_research_offer($1,$2,'Public offer','solana-usdc','101')", [o, v]),
  );
  const before = (await db.query("SELECT * FROM research_versions")).rows;
  const preflight = (await db.query(await readFile("supabase/check_escrow_accounting.sql", "utf8")))
    .rows[0];
  for (const value of Object.values(preflight)) assert.equal(value, true);
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((x) => x.endsWith("_escrow_accounting_foundation.sql")),
      "utf8",
    ),
  );
  const verified = (await db.query(await readFile("supabase/verify_escrow_accounting.sql", "utf8")))
    .rows[0];
  for (const [key, value] of Object.entries(verified)) assert.equal(value, true, key);
  assert.deepEqual((await db.query("SELECT * FROM research_versions")).rows, before);
  const d = crypto.randomUUID(),
    params = [
      d,
      o,
      b,
      "isolated-payer",
      "isolated-tx",
      0,
      "101",
      "isolated-escrow",
      "isolated-final-block",
      "a".repeat(64),
      "b".repeat(64),
    ];
  const call = (p = params, user = null, role = "service_role") =>
    as(
      user,
      () =>
        db.query(
          "SELECT settle_research_escrow_receipt($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id",
          p,
        ),
      role,
    );
  await assert.rejects(call(), /not registered/);
  await db.query(
    "INSERT INTO thesis_commerce.escrow_deployments(id,network,chain_reference,program_address,asset_id,source_digest)VALUES($1,'solana','isolated-chain','isolated-program','solana-usdc',$2)",
    [d, "c".repeat(64)],
  );
  await assert.rejects(call(), /disabled/);
  await assert.rejects(call(params, b, "authenticated"), /permission denied/);
  await assert.rejects(call(params, null, "anon"), /permission denied/);
  await assert.rejects(
    as(
      null,
      () =>
        db.query(
          "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','forged')",
          [b, v],
        ),
      "service_role",
    ),
    /permission denied/,
  );
  for (const table of ["escrow_receipts", "escrow_journal", "escrow_deployments"])
    await assert.rejects(
      as(b, () => db.query("SELECT * FROM thesis_commerce." + table)),
      /permission denied/,
    );
  // Synthetic isolated deployment approval; never run these inserts/updates on a live project.
  await db.query(
    "UPDATE thesis_commerce.escrow_deployments SET audit_reference='isolated-test-only',ingestion_enabled=true WHERE id=$1",
    [d],
  );
  await assert.rejects(call([...params.slice(0, 6), "102", ...params.slice(7)]), /exact offer/);
  const receipt = (await call()).rows[0].id;
  assert.equal((await call()).rows[0].id, receipt);
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM thesis_commerce.escrow_receipts")).rows[0].n,
    1,
  );
  const journal = (
    await db.query(
      "SELECT account,amount_atomic::text AS amount FROM thesis_commerce.escrow_journal ORDER BY account",
    )
  ).rows;
  assert.deepEqual(journal, [
    { account: "creator_payable", amount: "-91" },
    { account: "escrow_asset", amount: "101" },
    { account: "platform_revenue", amount: "-10" },
  ]);
  assert.equal(
    (await as(b, () => db.query("SELECT * FROM read_research_version($1)", [v]))).rows.length,
    1,
  );
  assert.equal(
    (await as(c, () => db.query("SELECT * FROM my_research_purchases()"))).rows.length,
    0,
  );
  assert.equal(
    (await as(b, () => db.query("SELECT * FROM my_research_purchases()"))).rows[0].gross_atomic,
    "101",
  );
  await assert.rejects(
    call([...params.slice(0, 4), "another-tx", 1, ...params.slice(6)]),
    /already has/,
  );
  const changed = [...params];
  changed[2] = c;
  await assert.rejects(call(changed), /already consumed/);
  await assert.rejects(
    db.query("UPDATE thesis_commerce.escrow_receipts SET gross_atomic=1 WHERE id=$1", [receipt]),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.escrow_journal WHERE receipt_id=$1", [receipt]),
    /immutable/,
  );
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.escrow_deployments SET program_address='replacement' WHERE id=$1",
      [d],
    ),
    /identity is immutable/,
  );
  await db.query(
    "UPDATE thesis_commerce.escrow_deployments SET ingestion_enabled=false WHERE id=$1",
    [d],
  );
  assert.equal((await call()).rows[0].id, receipt);
  // An atomic failure must leave neither a receipt, a journal nor an entitlement.
  const v2 = crypto.randomUUID(),
    o2 = crypto.randomUUID();
  await as(a, () =>
    db.query("SELECT create_research_version($1,$2,'Notes',repeat('private',20),'{}')", [v2, t.id]),
  );
  await as(a, () =>
    db.query("SELECT create_research_offer($1,$2,'Public offer','solana-usdc','1')", [o2, v2]),
  );
  await db.query(
    "UPDATE thesis_commerce.escrow_deployments SET ingestion_enabled=true WHERE id=$1",
    [d],
  );
  const p2 = [
    d,
    o2,
    c,
    "isolated-payer-2",
    "isolated-tx-2",
    0,
    "1",
    "isolated-escrow-2",
    "isolated-block-2",
    "a".repeat(64),
    "not-a-digest",
  ];
  await assert.rejects(call(p2), /check constraint/);
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM thesis_commerce.escrow_receipts")).rows[0].n,
    1,
  );
  assert.equal((await as(c, () => db.query("SELECT * FROM research_entitlements"))).rows.length, 0);
  p2[10] = "d".repeat(64);
  await call(p2);
  assert.equal(
    (
      await db.query(
        "SELECT amount_atomic::text AS amount FROM thesis_commerce.escrow_journal WHERE account='platform_revenue' ORDER BY amount_atomic DESC",
      )
    ).rows[0].amount,
    "0",
  );
  assert.deepEqual((await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows[0], t);
  // Deferred database constraints reject an orphan receipt even for an operator.
  await assert.rejects(
    db.query(
      `INSERT INTO thesis_commerce.escrow_receipts
    SELECT (jsonb_populate_record(NULL::thesis_commerce.escrow_receipts,
      to_jsonb(r)||jsonb_build_object('id',gen_random_uuid(),'buyer_id',$1::text,
      'transaction_id','isolated-orphan','escrow_reference','isolated-orphan'))).*
    FROM thesis_commerce.escrow_receipts r WHERE r.id=$2`,
      [c, receipt],
    ),
    /balanced journal and exact edition access/,
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM thesis_commerce.escrow_receipts")).rows[0].n,
    2,
  );
  console.log(
    "Escrow accounting SQL: disabled-by-default, backend-only ingestion, exact offer matching, atomic grants, replay protection, balanced allocations, immutable financial records and buyer privacy verified.",
  );
} finally {
  await db.close();
}
