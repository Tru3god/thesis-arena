import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = crypto.randomUUID(),
  bob = crypto.randomUUID(),
  session = crypto.randomUUID(),
  request = crypto.randomUUID();
const host = "3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n";
async function as(role, user, sql, args = []) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const result = await db.query(sql, args);
    await db.exec("COMMIT");
    return result;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
const migration = async (suffix) => {
  const f = (await readdir("supabase/migrations")).find((f) => f.endsWith(suffix));
  assert(f);
  await db.exec(await readFile(`supabase/migrations/${f}`, "utf8"));
};
const prepareSql = "SELECT * FROM prepare_research_bounty_funding($1,$2,$3,$4,$5,$6,$7)";
const prepareArgs = [
  alice,
  session,
  request,
  1,
  host,
  "Fve4G3jTEzZWJQrVJiEoqn1KWKMi1zfH7H9PgLkf21Ko",
  "FzuTvvCMUNvztioxVoyaZgcffyiGQxpt8LQQDTKwDFzY",
];
const signature = "1".repeat(88);
const recordSql = "SELECT * FROM record_research_bounty_funding($1,$2,$3,$4,$5,$6,$7)";
const state = {
  remaining: "10000001",
  disputed: false,
  cancelled: false,
  refunded: false,
  slots: [3333334, 3333334, 3333333].map((gross) => ({
    gross: String(gross),
    state: 0,
    researcher: "11111111111111111111111111111111",
    submission: "0".repeat(64),
  })),
};
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    "CREATE ROLE service_role BYPASSRLS;CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),not_after timestamptz);CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;",
  );
  await migration("_embedded_multichain_wallet_metadata.sql");
  await migration("_research_hub_drafts.sql");
  await migration("_research_bounty_funding_links.sql");
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
  await db.query(
    "INSERT INTO profiles(id,username,display_name) VALUES($1,'alice','Alice'),($2,'bob','Bob')",
    [alice, bob],
  );
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null)", [session, alice]);
  await db.query(
    "INSERT INTO user_embedded_wallets(user_id,privy_user_id,wallet_id,chain_type,address,supported_networks) VALUES($1,'did:privy:test','test-wallet','solana',$2,ARRAY['solana'])",
    [alice, host],
  );
  await as(
    "authenticated",
    alice,
    `INSERT INTO research_request_drafts(id,user_id,kind,title,brief,deliverables,judging_criteria,budget_atomic,winner_count,deadline,result_visibility) VALUES($1,$2,'bounty','Existing draft','Brief','Report','Evidence',10000001,3,now()+interval '1 hour','private')`,
    [request, alice],
  );
  assert.equal((await as("anon", null, "SELECT * FROM research_request_drafts")).rows.length, 0);
  await assert.rejects(as("authenticated", alice, prepareSql, prepareArgs), /permission denied/);
  await assert.rejects(as("service_role", null, prepareSql, prepareArgs), /disabled/);
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=true");
  await assert.rejects(
    as("service_role", null, prepareSql, [bob, session, ...prepareArgs.slice(2)]),
    /Active session/,
  );
  await assert.rejects(
    as("service_role", null, prepareSql, [...prepareArgs.slice(0, 3), 2, ...prepareArgs.slice(4)]),
    /Reload/,
  );
  const row = (await as("service_role", null, prepareSql, prepareArgs)).rows[0];
  assert.equal(row.terms_hash, createHash("sha256").update(row.manifest).digest("hex"));
  const manifest = JSON.parse(row.manifest);
  assert.equal(manifest.brief, "Brief");
  assert.equal(manifest.visibility, "private");
  assert.equal(manifest.feeBps, 200);
  assert.deepEqual(row.gross_slots, [3333334, 3333334, 3333333]);
  assert.equal(
    (await as("service_role", null, prepareSql, prepareArgs)).rows[0].terms_hash,
    row.terms_hash,
  );
  await assert.rejects(
    as("authenticated", alice, "UPDATE research_request_drafts SET title='Changed' WHERE id=$1", [
      request,
    ]),
    /linked to escrow/,
  );
  await assert.rejects(
    as("authenticated", alice, "DELETE FROM research_request_drafts WHERE id=$1", [request]),
    /linked to escrow/,
  );
  await assert.rejects(
    as("authenticated", alice, "UPDATE research_bounty_funding SET funding_signature=$1", [
      signature,
    ]),
    /permission denied/,
  );
  assert.equal(
    (await as("authenticated", alice, "SELECT * FROM research_bounty_funding")).rows.length,
    1,
  );
  assert.equal(
    (await as("authenticated", bob, "SELECT * FROM research_bounty_funding")).rows.length,
    0,
  );
  assert.equal((await as("anon", null, "SELECT * FROM research_bounty_funding")).rows.length, 0);
  const fundedAt = new Date().toISOString();
  const record = (s = state, slot = 100, sig = signature) =>
    as("service_role", null, recordSql, [alice, session, request, sig, slot, fundedAt, s]);
  await assert.rejects(
    as("authenticated", alice, recordSql, [
      alice,
      session,
      request,
      signature,
      100,
      fundedAt,
      state,
    ]),
    /permission denied/,
  );
  await assert.rejects(record({ ...state, remaining: "0" }), /conservation/);
  await assert.rejects(record({ ...state, slots: state.slots.slice(1) }), /Invalid escrow/);
  await assert.rejects(
    record({
      ...state,
      remaining: "6666667",
      slots: [{ ...state.slots[0], state: 2 }, ...state.slots.slice(1)],
    }),
    /premature/,
  );
  await record();
  await record(); // Idempotent same finalized receipt, no duplicate funding/rewards.
  assert.equal((await as("anon", null, "SELECT * FROM research_bounty_funding")).rows.length, 1);
  assert.equal(
    (await as("anon", null, "SELECT * FROM research_request_drafts")).rows[0].title,
    "Existing draft",
  );
  await assert.rejects(record(state, 99), /Stale/);
  await assert.rejects(record({ ...state, disputed: true }, 100), /Conflicting/);
  await assert.rejects(record(state, 101, "2".repeat(88)), /cannot change/);
  const cancelled = {
    ...state,
    remaining: "0",
    cancelled: true,
    refunded: true,
    slots: state.slots.map((s) => ({ ...s, state: 3 })),
  };
  await record(cancelled, 102);
  await assert.rejects(record(state, 103), /Terminal state/);
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=false");
  await assert.rejects(record(cancelled, 103), /disabled/);
  assert.equal((await db.query("SELECT count(*) n FROM research_bounty_funding")).rows[0].n, 1);
  assert.equal((await db.query("SELECT count(*) n FROM theses")).rows[0].n, 0);
  for (const table of ["public.research_bounty_funding", "thesis_bounties.deployment"]) {
    assert(
      (await db.query("SELECT relrowsecurity FROM pg_class WHERE oid=$1::regclass", [table]))
        .rows[0].relrowsecurity,
    );
    for (const role of ["anon", "authenticated", "service_role"]) {
      assert.equal(
        (await db.query("SELECT has_table_privilege($1,$2,'TRUNCATE') allowed", [role, table]))
          .rows[0].allowed,
        false,
      );
    }
  }
  const safety = await db.query(
    await readFile("supabase/verify_research_bounty_funding.sql", "utf8"),
  );
  assert(
    Object.values(safety.rows[0]).every((value) => value === true),
    "All rollout safety checks must be true",
  );
  console.log(
    "Bounty funding database checks passed: gated devnet, frozen drafts, ownership, manifest hash, exact slots, public-after-proof, replay/stale evidence, settlement timing, cancellation and permissions.",
  );
} finally {
  await db.close();
}
