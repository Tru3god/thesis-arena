import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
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
const cmd = "SELECT * FROM research_bounty_submission_command($1,$2,$3,$4,$5,$6)";
const payload = {
  title: "Validator economics",
  content: "Evidence-backed private report",
  evidenceUrl: "https://example.org/report",
};
const run = (action, p = payload, id = sub, user = author, session = asession) =>
  as("service_role", null, cmd, [action, user, session, id, request, p]);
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
  await as(
    "service_role",
    null,
    "SELECT * FROM record_research_bounty_funding($1,$2,$3,$4,100,now(),$5)",
    [
      host,
      hs,
      request,
      "1".repeat(88),
      {
        remaining: "10000000",
        disputed: false,
        cancelled: false,
        refunded: false,
        slots: [
          { gross: "5000000", state: 0 },
          { gross: "5000000", state: 0 },
        ],
      },
    ],
  );
  await db.exec("UPDATE thesis_bounties.deployment SET enabled=false");

  await migration("_research_bounty_award_proposals.sql");
  await db.exec("UPDATE thesis_bounties.deployment SET submissions_enabled=true");
  await run("prepare");
  await run("wire", {
    wire: "AAAA",
    blockhash: "11111111111111111111111111111111",
    feeLamports: 5000,
    rentLamports: 0,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  await run("stage", { wire: "BBBB", signature: "2".repeat(88) });
  await run("confirm", {
    signature: "2".repeat(88),
    slot: 101,
    confirmedAt: new Date(Date.now() - 120000).toISOString(),
  });
  // Local fixture clock positioning only; never alters the live contract windows.
  await db.query(
    "UPDATE research_bounty_funding SET funded_at=now()-interval '3 minutes',deadline=now()-interval '1 minute',review_until=now()-interval '1 minute'+interval '14 days',settle_after=now()-interval '1 minute'+interval '21 days' WHERE request_id=$1",
    [request],
  );
  const proposal = crypto.randomUUID();
  const state = {
    remaining: "10000000",
    cancelled: false,
    disputed: false,
    reviewLocked: false,
    slots: [
      { gross: "5000000", state: 0 },
      { gross: "5000000", state: 0 },
    ],
  };
  const sql = "SELECT * FROM research_bounty_award_command($1,$2,$3,$4,$5,$6)";
  const choice = { submissionId: sub, slot: 0, state };
  const award = (action, p = choice, id = proposal, user = host, session = hs) =>
    as("service_role", null, sql, [action, user, session, id, request, p]);
  await assert.rejects(award("prepare"), /disabled/);
  await db.exec("UPDATE thesis_bounties.deployment SET awards_enabled=true");
  await assert.rejects(
    as("authenticated", host, sql, ["prepare", host, hs, proposal, request, choice]),
    /permission denied/,
  );
  await assert.rejects(award("prepare", choice, proposal, author, asession), /no rows/);
  await assert.rejects(award("prepare", choice, proposal, host, asession), /Active session/);
  await assert.rejects(award("prepare", { ...choice, slot: 2 }), /Invalid reward slot/);
  await assert.rejects(
    award("prepare", { ...choice, state: { ...state, disputed: true } }),
    /review window/,
  );
  await assert.rejects(
    award("prepare", { ...choice, state: { ...state, reviewLocked: true } }),
    /review window/,
  );
  const first = (await award("prepare")).rows[0];
  assert.equal(first.gross_atomic, 5000000);
  assert.equal(
    first.content_hash,
    (await db.query("SELECT content_hash FROM research_bounty_submissions WHERE id=$1", [sub]))
      .rows[0].content_hash,
  );
  assert.equal((await award("prepare")).rows[0].id, proposal);
  await assert.rejects(award("prepare", { ...choice, slot: 1 }), /selection cannot change/);
  await assert.rejects(
    award("prepare", { ...choice, slot: 1 }, crypto.randomUUID()),
    /unique constraint/,
  );
  await assert.rejects(
    as("authenticated", host, "UPDATE research_bounty_award_proposals SET status='confirmed'"),
    /permission denied/,
  );
  assert.equal(
    (await as("authenticated", author, "SELECT * FROM research_bounty_award_proposals")).rows
      .length,
    0,
  );
  await assert.rejects(
    as("anon", null, "SELECT * FROM research_bounty_award_proposals"),
    /permission denied/,
  );
  await award("wire", {
    wire: "AAAA",
    blockhash: "11111111111111111111111111111111",
    feeLamports: 5000,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  await assert.rejects(
    award("wire", {
      wire: "CCCC",
      blockhash: "11111111111111111111111111111111",
      feeLamports: 5000,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    }),
    /cannot be replaced/,
  );
  const signed = { wire: "DDDD", signature: "3".repeat(88) };
  await award("stage", signed);
  await award("stage", signed);
  await assert.rejects(
    award("confirm", {
      signature: "4".repeat(88),
      slot: 102,
      confirmedAt: new Date().toISOString(),
    }),
    /Invalid finalized/,
  );
  await award("confirm", {
    signature: signed.signature,
    slot: 102,
    confirmedAt: new Date().toISOString(),
  });
  await award("confirm", {
    signature: signed.signature,
    slot: 102,
    confirmedAt: new Date().toISOString(),
  });
  await assert.rejects(award("expire", {}), /immutable/);
  assert.equal(
    (await as("authenticated", host, "SELECT * FROM research_bounty_award_proposals")).rows.length,
    1,
  );
  const duplicate = {
    ...state,
    slots: [
      { gross: "5000000", state: 1, researcher: "qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3" },
      state.slots[1],
    ],
  };
  await assert.rejects(
    award("prepare", { ...choice, slot: 1, state: duplicate }, crypto.randomUUID()),
    /already has/,
  );
  const pending = crypto.randomUUID();
  await award("prepare", { ...choice, slot: 1 }, pending);
  await award("expire", {}, pending);
  assert.equal(
    (await db.query("SELECT enabled FROM thesis_bounties.deployment")).rows[0].enabled,
    false,
  );
  assert.equal(
    (await db.query("SELECT chain_state->>'remaining' n FROM research_bounty_funding")).rows[0].n,
    "10000000",
  );
  for (const role of ["anon", "authenticated", "service_role"])
    assert.equal(
      (
        await db.query(
          "SELECT has_table_privilege($1,'research_bounty_award_proposals','INSERT,UPDATE,DELETE,TRUNCATE') allowed",
          [role],
        )
      ).rows[0].allowed,
      false,
    );
  await db.exec(
    "UPDATE thesis_bounties.deployment SET awards_enabled=false,submissions_enabled=false",
  );
  const safety = await db.query(
    await readFile("supabase/verify_research_bounty_awards.sql", "utf8"),
  );
  assert(Object.values(safety.rows[0]).every((v) => v === true));
  console.log(
    "Award SQL passed: host/session isolation, frozen selection, single pending proposal, winner count, duplicate winners, immutable receipts, disabled funding and unchanged principal.",
  );
} finally {
  await db.close();
}
