import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite(),
  host = crypto.randomUUID(),
  author = crypto.randomUUID(),
  other = crypto.randomUUID(),
  reviewer = crypto.randomUUID(),
  request = crypto.randomUUID(),
  sub = crypto.randomUUID();
const hs = crypto.randomUUID(),
  asession = crypto.randomUUID(),
  os = crypto.randomUUID();
async function as(role, user, sql, args = []) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const r = await db.query(sql, args);
    await db.exec("COMMIT");
    return r;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
async function migration(suffix) {
  const file = (await readdir("supabase/migrations")).find((f) => f.endsWith(suffix));
  assert(file);
  await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    "CREATE ROLE service_role BYPASSRLS;CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),not_after timestamptz);CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;",
  );
  await migration("_embedded_multichain_wallet_metadata.sql");
  await migration("_research_hub_drafts.sql");
  await migration("_research_bounty_funding_links.sql");
  await migration("_research_bounty_submissions.sql");
  for (const [id, name] of [
    [host, "host"],
    [author, "author"],
    [other, "other"],
    [reviewer, "reviewer"],
  ]) {
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [id]);
    await db.query("INSERT INTO profiles(id,username,display_name) VALUES($1,$2,$2)", [id, name]);
  }
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null),($3,$4,null),($5,$6,null)", [
    hs,
    host,
    asession,
    author,
    os,
    other,
  ]);
  for (const [user, address] of [
    [host, "3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n"],
    [author, "qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3"],
    [other, "68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS"],
  ])
    await db.query(
      "INSERT INTO user_embedded_wallets(user_id,privy_user_id,wallet_id,chain_type,address,supported_networks) VALUES($1,$2,$2,'solana',$3,ARRAY['solana'])",
      [user, user, address],
    );
  await as(
    "authenticated",
    host,
    `INSERT INTO research_request_drafts(id,user_id,kind,title,brief,deliverables,judging_criteria,budget_atomic,winner_count,deadline,result_visibility) VALUES($1,$2,'bounty','Bounty','Brief','Report','Evidence',10000000,2,now()+interval '1 hour','private')`,
    [request, host],
  );
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=true");
  await as(
    "service_role",
    null,
    "SELECT * FROM prepare_research_bounty_funding($1,$2,$3,1,$4,$5,$6)",
    [
      host,
      hs,
      request,
      "3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n",
      "Fve4G3jTEzZWJQrVJiEoqn1KWKMi1zfH7H9PgLkf21Ko",
      "FzuTvvCMUNvztioxVoyaZgcffyiGQxpt8LQQDTKwDFzY",
    ],
  );

  await migration("_research_bounty_award_proposals.sql");
  await migration("_research_bounty_funding_transactions.sql");
  let attempt = crypto.randomUUID();
  const commandSql = "SELECT * FROM research_bounty_funding_command($1,$2,$3,$4,$5,$6)";
  const command = (action, p = {}, id = attempt, user = host, session = hs) =>
    as("service_role", null, commandSql, [action, user, session, id, request, p]);
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=false");
  await assert.rejects(command("prepare"), /disabled/);
  const verify = (
    await db.query(
      await readFile("supabase/verify_research_bounty_funding_transactions.sql", "utf8"),
    )
  ).rows[0];
  assert(
    Object.values(verify).every((v) => v === true),
    JSON.stringify(verify),
  );
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=true");
  await assert.rejects(command("prepare", {}, attempt, other, os));
  await assert.rejects(command("prepare", {}, attempt, host, os), /Active session/);
  await command("prepare");
  await command("prepare");
  await assert.rejects(command("prepare", {}, crypto.randomUUID()), /unique/);
  assert.equal(
    (await as("authenticated", host, "SELECT * FROM research_bounty_funding_transactions")).rows
      .length,
    1,
  );
  assert.equal(
    (await as("authenticated", other, "SELECT * FROM research_bounty_funding_transactions")).rows
      .length,
    0,
  );
  await assert.rejects(
    as("anon", null, "SELECT * FROM research_bounty_funding_transactions"),
    /permission/,
  );
  await assert.rejects(
    as("authenticated", host, commandSql, ["prepare", host, hs, attempt, request, {}]),
    /permission/,
  );
  for (const role of ["authenticated", "service_role"]) {
    await assert.rejects(
      as(role, host, "UPDATE research_bounty_funding_transactions SET status='confirmed'"),
      /permission/,
    );
    await assert.rejects(
      as(role, host, "DELETE FROM research_bounty_funding_transactions"),
      /permission/,
    );
    await assert.rejects(
      as(role, host, "TRUNCATE research_bounty_funding_transactions"),
      /permission/,
    );
  }
  await command("expire");
  assert.equal((await command("prepare")).rows[0].status, "expired");
  attempt = crypto.randomUUID();
  await command("prepare");
  const wire = {
    wire: "AAAA",
    blockhash: "11111111111111111111111111111111",
    feeLamports: 5000,
    rentLamports: 20000,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  await command("wire", wire);
  await command("wire", wire);
  await assert.rejects(command("wire", { ...wire, wire: "CCCC" }), /cannot be replaced/);
  await assert.rejects(
    command("confirm", {
      signature: "1".repeat(88),
      slot: 100,
      confirmedAt: new Date().toISOString(),
    }),
    /receipt/,
  );
  await command("stage", { wire: "BBBB", signature: "1".repeat(88) });
  await command("stage", { wire: "BBBB", signature: "1".repeat(88) });
  await assert.rejects(command("stage", { wire: "CCCC", signature: "2".repeat(88) }), /fresh/);
  const state = {
    remaining: "10000000",
    disputed: false,
    cancelled: false,
    refunded: false,
    slots: [
      { gross: "5000000", state: 0 },
      { gross: "5000000", state: 0 },
    ],
  };
  const fundedAt = new Date().toISOString();
  await as(
    "service_role",
    null,
    "SELECT * FROM record_research_bounty_funding($1,$2,$3,$4,100,$5,$6)",
    [host, hs, request, "1".repeat(88), fundedAt, state],
  );
  await command("confirm", { signature: "1".repeat(88), slot: 100, confirmedAt: fundedAt });
  await command("confirm", { signature: "1".repeat(88), slot: 100, confirmedAt: fundedAt });
  await assert.rejects(command("expire"), /immutable/);
  await assert.rejects(command("prepare", {}, crypto.randomUUID()), /again/);
  assert.equal(
    (
      await db.query(
        "SELECT chain_state->>'remaining' amount FROM research_bounty_funding WHERE request_id=$1",
        [request],
      )
    ).rows[0].amount,
    "10000000",
  );
  await assert.rejects(
    as("authenticated", host, "UPDATE research_request_drafts SET title='Changed' WHERE id=$1", [
      request,
    ]),
    /linked/,
  );
  console.log(
    "Funding outbox: disabled defaults, ownership/session/RLS, immutable wires, pending uniqueness, exact verified receipt, replay and unchanged escrow principal passed.",
  );
} finally {
  await db.close();
}
