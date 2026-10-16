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
  await assert.rejects(run("prepare"), /disabled/);
  await db.exec("UPDATE thesis_bounties.deployment SET submissions_enabled=true");
  await assert.rejects(
    as("authenticated", author, cmd, ["prepare", author, asession, sub, request, payload]),
    /permission denied/,
  );
  await assert.rejects(run("prepare", payload, sub, host, hs), /independent researcher/);
  await assert.rejects(run("prepare", payload, sub, author, hs), /Active session/);
  const prepared = (await run("prepare")).rows[0];
  assert.equal(prepared.content_hash, createHash("sha256").update(prepared.manifest).digest("hex"));
  assert.equal(prepared.content, payload.content);
  assert.equal(prepared.status, "prepared");
  assert.equal((await run("prepare")).rows[0].id, sub);
  await assert.rejects(run("prepare", { ...payload, content: "Replaced" }), /cannot change/);
  await assert.rejects(run("prepare", payload, sub, other, os), /ownership/);
  await assert.rejects(
    run("prepare", { ...payload, title: "Another version" }, crypto.randomUUID()),
    /unique constraint/,
  );
  for (const user of [host, other, reviewer, null])
    assert.equal(
      (await as(user ? "authenticated" : "anon", user, "SELECT * FROM research_bounty_submissions"))
        .rows.length,
      0,
    );
  assert.equal(
    (await as("authenticated", author, "SELECT * FROM research_bounty_submissions")).rows.length,
    1,
  );
  await assert.rejects(
    as("authenticated", author, "UPDATE research_bounty_submissions SET status='confirmed'"),
    /permission denied/,
  );
  await assert.rejects(
    run("stage", { wire: "AAAA", signature: "2".repeat(88) }),
    /fresh submission/,
  );
  await run("wire", {
    feeLamports: 10000,
    rentLamports: 2000000,
    wire: "AAAA",
    blockhash: "11111111111111111111111111111111",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  await assert.rejects(
    run("wire", {
      feeLamports: 10000,
      rentLamports: 2000000,
      wire: "BBBB",
      blockhash: "11111111111111111111111111111111",
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    }),
    /cannot be replaced/,
  );
  const signed = { wire: "CCCC", signature: "2".repeat(88) };
  await run("stage", signed);
  await run("stage", signed);
  await assert.rejects(
    run("confirm", { signature: "3".repeat(88), slot: 101, confirmedAt: new Date().toISOString() }),
    /Invalid finalized/,
  );
  await run("confirm", {
    signature: signed.signature,
    slot: 101,
    confirmedAt: new Date().toISOString(),
  });
  await run("confirm", {
    signature: signed.signature,
    slot: 101,
    confirmedAt: new Date().toISOString(),
  });
  assert.equal(
    (await as("authenticated", host, "SELECT * FROM research_bounty_submissions")).rows.length,
    1,
  );
  assert.equal(
    (await as("authenticated", other, "SELECT * FROM research_bounty_submissions")).rows.length,
    0,
  );
  assert.equal(
    (await as("anon", null, "SELECT * FROM research_bounty_submissions")).rows.length,
    0,
  );
  await db.query("INSERT INTO thesis_bounties.reviewers VALUES($1,$2)", [request, reviewer]);
  assert.equal(
    (await as("authenticated", reviewer, "SELECT * FROM research_bounty_submissions")).rows.length,
    1,
  );
  await assert.rejects(run("expire", {}), /Confirmed research/);
  await assert.rejects(run("prepare", payload, crypto.randomUUID()), /unique constraint/);
  // Fixture-only change of visibility exercises public RLS; real funding manifests are frozen by the backend.
  await db.query(
    'UPDATE research_bounty_funding SET manifest=(manifest::jsonb || \'{"visibility":"public"}\'::jsonb)::text WHERE request_id=$1',
    [request],
  );
  assert.equal(
    (await as("anon", null, "SELECT * FROM research_bounty_submissions")).rows.length,
    1,
  );
  const second = crypto.randomUUID();
  await run("prepare", { ...payload, content: "Second version" }, second);
  await run("expire", {}, second);
  await run("prepare", { ...payload, content: "Second version" }, crypto.randomUUID());
  assert.equal(
    (await as("anon", null, "SELECT * FROM research_bounty_submissions")).rows.length,
    1,
  ); // Never expose prepared/expired versions.
  for (const role of ["anon", "authenticated", "service_role"])
    assert.equal(
      (
        await db.query(
          "SELECT has_table_privilege($1,'research_bounty_submissions','INSERT,UPDATE,DELETE,TRUNCATE') allowed",
          [role],
        )
      ).rows[0].allowed,
      false,
    );
  assert.equal(
    (await db.query("SELECT enabled FROM thesis_bounties.deployment")).rows[0].enabled,
    false,
  );
  assert.equal((await db.query("SELECT count(*) n FROM theses")).rows[0].n, 0);
  await db.exec("UPDATE thesis_bounties.deployment SET submissions_enabled=false");
  const safety = await db.query(
    await readFile("supabase/verify_research_bounty_submissions.sql", "utf8"),
  );
  assert(
    Object.values(safety.rows[0]).every((value) => value === true),
    "Rollout safety checks must all be true",
  );
  console.log(
    "Research submission SQL passed: disabled funding, explicit eligibility, private/public/reviewer RLS, immutable content, active sessions, single pending version, durable transaction staging, idempotent confirmation and protected writes.",
  );
} finally {
  await db.close();
}
