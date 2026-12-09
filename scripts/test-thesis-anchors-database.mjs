import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite(),
  a = crypto.randomUUID(),
  b = crypto.randomUUID(),
  sid = crypto.randomUUID();
const wallet = "11111111111111111111111111111112";
async function as(role, uid, sql, args = []) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.session_id',$2,true)",
      [uid ?? "", sid],
    );
    const r = await db.query(sql, args);
    await db.exec("COMMIT");
    return r;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
async function migration(suffix) {
  const name = (await readdir("supabase/migrations")).find((f) => f.endsWith(suffix));
  assert(name);
  await db.exec(await readFile(`supabase/migrations/${name}`, "utf8"));
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(`CREATE ROLE service_role BYPASSRLS; CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
 CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text);
 CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`);
  for (const suffix of [
    "_complete_thesis_architecture.sql",
    "_public_profiles.sql",
    "_discovery_follows.sql",
    "_prediction_resolution.sql",
    "_restrict_resolution_function_grants.sql",
    "_token_tracking.sql",
    "_unified_markets.sql",
    "_automatic_settlement.sql",
    "_thesis_image_attachments.sql",
    "_unique_thesis_views.sql",
    "_research_dashboard.sql",
    "_monetization_foundation.sql",
    "_embedded_multichain_wallet_metadata.sql",
    "_escrow_accounting_foundation.sql",
    "_wallet_purchase_intents.sql",
    "_verified_checkout.sql",
    "_thesis_usdc_tips.sql",
    "_profile_tips_dashboard.sql",
    "_inner_thesians_access_foundation.sql",
    "_protected_thesis_publishing.sql",
  ])
    await migration(suffix);
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [a, b]);
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null)", [sid, a]);
  await db.query(
    "INSERT INTO profiles(id,username,display_name) VALUES($1,'anchor_author','Anchor Author'),($2,'other_author','Other Author') ON CONFLICT(id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name",
    [a, b],
  );
  await db.query(
    "SELECT record_embedded_wallet_metadata($1,$2,'did:privy:anchor',null,'solana',$3)",
    [a, sid, wallet],
  );
  const thesis = (
    await as(
      "authenticated",
      a,
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at)
 VALUES($1,'Solana','SOL','Bullish','Original anchor prediction',repeat('Research evidence ',8),7,'1 month','100','Original invalidation condition',now()+interval '1 month') RETURNING *`,
      [a],
    )
  ).rows[0];
  const original = JSON.stringify(
    (await db.query("SELECT * FROM theses WHERE id=$1", [thesis.id])).rows,
  );
  await migration("_devnet_thesis_anchors.sql");
  assert.equal(
    JSON.stringify((await db.query("SELECT * FROM theses WHERE id=$1", [thesis.id])).rows),
    original,
  );
  const prepare = "SELECT prepare_thesis_devnet_anchor($1) AS proof",
    read = "SELECT read_thesis_devnet_anchor($1) AS proof";
  await assert.rejects(as("anon", null, prepare, [thesis.id]), /permission denied/);
  await assert.rejects(as("authenticated", b, prepare, [thesis.id]), /Only your/);
  const protectedId = crypto.randomUUID();
  await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
    protectedId,
    {
      access_type: "super",
      public_preview: "Public preview of protected research that must never be anchored here.",
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "Protected original research",
      reasoning: "Private original analysis that must remain protected. ".repeat(3),
      conviction: 7,
      horizon: "1 month",
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      invalidation: "Private invalidation conditions",
      target: "100",
      evidence: [],
      image_paths: [],
    },
  ]);
  await assert.rejects(
    as("authenticated", a, prepare, [protectedId]),
    /Only your published free thesis/,
  );
  assert.equal((await as("anon", null, read, [protectedId])).rows[0].proof, null);
  await db.query("UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id=$1", [sid]);
  await assert.rejects(as("authenticated", a, prepare, [thesis.id]), /Active session required/);
  await db.query("UPDATE auth.sessions SET not_after=null WHERE id=$1", [sid]);
  const p = (await as("authenticated", a, prepare, [thesis.id])).rows[0].proof;
  assert.equal(p.content_hash, createHash("sha256").update(p.snapshot_text, "utf8").digest("hex"));
  assert.equal(p.signer, wallet);
  assert.equal(p.signature, null);
  assert.equal(JSON.parse(p.snapshot_text).reasoning, thesis.reasoning);
  assert.equal((await as("anon", null, read, [thesis.id])).rows[0].proof, null);
  assert.equal((await as("authenticated", b, read, [thesis.id])).rows[0].proof, null);
  assert.deepEqual((await as("authenticated", a, prepare, [thesis.id])).rows[0].proof, p);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(
      as(role, a, "UPDATE thesis_devnet_anchors SET snapshot_text=$1 WHERE thesis_id=$2", [
        "forged",
        thesis.id,
      ]),
      /permission denied/,
    );
    await assert.rejects(
      as(role, a, "DELETE FROM thesis_devnet_anchors WHERE thesis_id=$1", [thesis.id]),
      /permission denied/,
    );
  }
  await assert.rejects(
    db.query("UPDATE thesis_devnet_anchors SET snapshot_text=$1 WHERE thesis_id=$2", [
      "forged",
      thesis.id,
    ]),
    /immutable/,
  );
  const record = "SELECT record_thesis_devnet_anchor($1,$2,$3,$4) AS proof",
    sig = "2".repeat(88),
    at = new Date().toISOString();
  for (const role of ["anon", "authenticated"])
    await assert.rejects(as(role, a, record, [thesis.id, sig, 100, at]), /permission denied/);
  await assert.rejects(
    as("service_role", null, record, [thesis.id, sig, 100, "2020-01-01T00:00:00Z"]),
    /does not match/,
  );
  const confirmed = (await as("service_role", null, record, [thesis.id, sig, 100, at])).rows[0]
    .proof;
  assert.equal(confirmed.signature, sig);
  assert.equal((await as("anon", null, read, [thesis.id])).rows[0].proof.signature, sig);
  assert.deepEqual(
    (await as("service_role", null, record, [thesis.id, sig, 100, at])).rows[0].proof,
    confirmed,
  );
  await assert.rejects(
    as("service_role", null, record, [thesis.id, "3".repeat(88), 101, at]),
    /immutable receipt/,
  );
  await assert.rejects(
    db.query("UPDATE thesis_devnet_anchors SET verified_at=now() WHERE thesis_id=$1", [thesis.id]),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM thesis_devnet_anchors WHERE thesis_id=$1", [thesis.id]),
    /cannot be deleted/,
  );
  assert.equal(
    JSON.stringify((await db.query("SELECT * FROM theses WHERE id=$1", [thesis.id])).rows),
    original,
  );
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM thesis_settlement_evidence")).rows[0].n,
    0,
  );
  // Test-only privileged tampering: verify the public comparison detects a bypassed original guard.
  await db.exec("BEGIN; ALTER TABLE theses DISABLE TRIGGER USER");
  await db.query("UPDATE theses SET headline='Changed after anchoring' WHERE id=$1", [thesis.id]);
  await db.exec("ALTER TABLE theses ENABLE TRIGGER USER");
  const changed = (await db.query(read, [thesis.id])).rows[0].proof;
  assert.equal(changed.original_matches, false);
  assert.equal(changed.snapshot_text, p.snapshot_text);
  await db.exec("ROLLBACK");
  assert.equal((await as("anon", null, read, [thesis.id])).rows[0].proof.original_matches, true);
  await migration("_publication_proofs_mainnet.sql");
  const unifiedRead = "SELECT read_thesis_proof($1) AS proof";
  const prepareMainnet = "SELECT prepare_thesis_mainnet_anchor($1) AS proof";
  const recordMainnet = "SELECT record_thesis_mainnet_anchor($1,$2,$3,$4) AS proof";
  // Existing devnet receipt is returned unchanged and never relabelled as mainnet.
  assert.deepEqual((await as("anon", null, unifiedRead, [thesis.id])).rows[0].proof, confirmed);
  assert.equal(
    (await as("authenticated", a, prepareMainnet, [thesis.id])).rows[0].proof.cluster,
    "devnet",
  );
  const newId = crypto.randomUUID();
  await as(
    "authenticated",
    a,
    `INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at)
     VALUES($1,$2,'Solana','SOL','Bullish','Automatically fingerprinted research',repeat('Research evidence ',8),7,'1 month','100','Original invalidation condition',now()+interval '1 month')`,
    [newId, a],
  );
  const frozen = (await as("anon", null, unifiedRead, [newId])).rows[0].proof;
  assert.equal(frozen.cluster, "mainnet");
  assert.equal(frozen.signer, null);
  assert.equal(frozen.signature, null);
  assert.equal(
    frozen.content_hash,
    createHash("sha256").update(frozen.snapshot_text, "utf8").digest("hex"),
  );
  assert.equal(JSON.parse(frozen.snapshot_text).thesisId, newId);
  await assert.rejects(as("authenticated", b, prepareMainnet, [newId]), /Only your/);
  await assert.rejects(as("anon", null, prepareMainnet, [newId]), /permission denied/);
  const mainProof = (await as("authenticated", a, prepareMainnet, [newId])).rows[0].proof;
  assert.equal(mainProof.content_hash, frozen.content_hash);
  assert.equal(mainProof.signer, wallet);
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(
      as(
        role,
        a,
        "UPDATE thesis_publication_proofs SET content_hash=repeat('a',64) WHERE thesis_id=$1",
        [newId],
      ),
      /permission denied/,
    );
    await assert.rejects(
      as(role, a, "DELETE FROM thesis_publication_proofs WHERE thesis_id=$1", [newId]),
      /permission denied/,
    );
  }
  await assert.rejects(
    db.query("UPDATE thesis_publication_proofs SET prepared_at=now() WHERE thesis_id=$1", [newId]),
    /immutable/,
  );
  await assert.rejects(
    as("authenticated", a, recordMainnet, [newId, "4".repeat(88), 222, new Date().toISOString()]),
    /permission denied/,
  );
  const mainAt = new Date().toISOString();
  const receipt = (
    await as("service_role", null, recordMainnet, [newId, "4".repeat(88), 222, mainAt])
  ).rows[0].proof;
  assert.equal(receipt.cluster, "mainnet");
  assert.equal(
    (await as("anon", null, unifiedRead, [newId])).rows[0].proof.signature,
    receipt.signature,
  );
  assert.deepEqual(
    (await as("service_role", null, recordMainnet, [newId, "4".repeat(88), 222, mainAt])).rows[0]
      .proof,
    receipt,
  );
  await assert.rejects(
    as("service_role", null, recordMainnet, [newId, "5".repeat(88), 223, mainAt]),
    /immutable receipt/,
  );
  // Paid original body is frozen only at transaction end and uses the existing access policy.
  const paidId = crypto.randomUUID();
  await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
    paidId,
    {
      access_type: "super",
      public_preview: "Public preview of private research with its original protected.",
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "Privately fingerprinted publication",
      reasoning: "Original PRIVATE research evidence that must never be public. ".repeat(3),
      conviction: 7,
      horizon: "1 month",
      invalidation: "Private invalidation criteria",
      target: "100",
      evidence: [],
      image_paths: [],
    },
  ]);
  const privateProof = (await as("authenticated", a, unifiedRead, [paidId])).rows[0].proof;
  assert(privateProof.snapshot_text.includes("Original PRIVATE research"));
  assert.equal(privateProof.signature, null);
  assert.equal((await as("anon", null, unifiedRead, [paidId])).rows[0].proof, null);
  assert.equal((await as("authenticated", b, unifiedRead, [paidId])).rows[0].proof, null);
  const paidPrepared = (await as("authenticated", a, prepareMainnet, [paidId])).rows[0].proof;
  assert.equal(paidPrepared.content_hash, privateProof.content_hash);
  await assert.rejects(as("authenticated", b, prepareMainnet, [paidId]), /Only your published/);
  const paidAt = new Date().toISOString();
  const paidReceipt = (
    await as("service_role", null, recordMainnet, [paidId, "6".repeat(88), 333, paidAt])
  ).rows[0].proof;
  assert.equal(paidReceipt.signature, "6".repeat(88));
  const publicCommitment = "SELECT read_thesis_proof_commitment($1) AS proof";
  const safe = (await as("anon", null, publicCommitment, [paidId])).rows[0].proof;
  assert.equal(safe.content_hash, privateProof.content_hash);
  assert.equal(safe.signature, paidReceipt.signature);
  assert.deepEqual(
    Object.keys(safe).sort(),
    [
      "thesis_id",
      "author_id",
      "signer",
      "cluster",
      "schema_version",
      "content_hash",
      "prepared_at",
      "signature",
      "finalized_slot",
      "block_time",
      "verified_at",
    ].sort(),
  );
  assert(!JSON.stringify(safe).includes("Original PRIVATE"));
  assert.equal((await as("anon", null, unifiedRead, [paidId])).rows[0].proof, null);
  // Membership reuses the existing paid-access policy; a status without a paid period grants nothing.
  const plan = crypto.randomUUID(),
    membership = crypto.randomUUID();
  await as("authenticated", a, "SELECT set_creator_subscription_price($1,'1000000')", [plan]);
  await as(
    "service_role",
    null,
    "INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES($1,$2,$3,$4)",
    [membership, a, b, plan],
  );
  await as(
    "service_role",
    null,
    "UPDATE thesis_commerce.creator_subscriptions SET status='active' WHERE id=$1",
    [membership],
  );
  assert.equal((await as("authenticated", b, unifiedRead, [paidId])).rows[0].proof, null);
  await as(
    "service_role",
    null,
    "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now()-interval '1 day',(now()-interval '1 day')+interval '1 month','proof-membership-test')",
    [crypto.randomUUID(), membership],
  );
  assert.equal(
    (await as("authenticated", b, unifiedRead, [paidId])).rows[0].proof.snapshot_text,
    privateProof.snapshot_text,
  );
  await as("authenticated", b, "SELECT cancel_creator_subscription($1)", [membership]);
  assert.equal((await as("authenticated", b, unifiedRead, [paidId])).rows[0].proof, null);
  // Premium purchase is version-specific; it does not grant access to Super research.
  const premiumId = crypto.randomUUID();
  await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
    premiumId,
    {
      access_type: "premium",
      unlock_price_atomic: "1000000",
      public_preview: "A public preview of this private premium original publication.",
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "Premium proof purchase boundary",
      reasoning: "Premium ORIGINAL confidential research that is version specific. ".repeat(3),
      conviction: 7,
      horizon: "1 month",
      invalidation: "Private invalidation criteria",
      target: "100",
      evidence: [],
      image_paths: [],
    },
  ]);
  assert.equal((await as("authenticated", b, unifiedRead, [premiumId])).rows[0].proof, null);
  // Test-only privileged fixture: normal service inserts remain revoked by escrow migration.
  await db.query(
    "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','proof-purchase-test')",
    [b, premiumId],
  );
  assert(
    (await as("authenticated", b, unifiedRead, [premiumId])).rows[0].proof.snapshot_text.includes(
      "Premium ORIGINAL",
    ),
  );
  assert.equal((await as("authenticated", b, unifiedRead, [paidId])).rows[0].proof, null);
  assert.equal((await as("anon", null, unifiedRead, [premiumId])).rows[0].proof, null);
  // Upgrade the live-shaped proof/payment database without rewriting any old proof.
  const legacyOracle = (
    await as(
      "authenticated",
      a,
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,settlement_rule)
    VALUES($1,'Solana','SOL','Bullish','Preserved Coinbase automatic original',repeat('original ',8),7,'1 month','100',$2,now()+interval '1 month','solana','reach_close') RETURNING id`,
      [
        a,
        "Automatic rule: reach_close. Only Coinbase USD one-minute closing prices and the original target/deadline decide this prediction; no additional invalidation conditions.",
      ],
    )
  ).rows[0].id;
  const oldProofRows = JSON.stringify(
    (await db.query("SELECT * FROM thesis_publication_proofs ORDER BY thesis_id")).rows,
  );
  await migration("_coingecko_verification.sql");
  await migration("_coingecko_publication_proofs.sql");
  assert.equal(
    JSON.stringify(
      (await db.query("SELECT * FROM thesis_publication_proofs ORDER BY thesis_id")).rows,
    ),
    oldProofRows,
  );
  for (const originalId of [newId, paidId, premiumId]) {
    assert.equal(
      (await as("authenticated", a, unifiedRead, [originalId])).rows[0].proof.original_matches,
      true,
    );
  }
  const analystRef = {
    provider: "coingecko",
    version: 2,
    kind: "coin",
    coinId: "solana",
    intervalSeconds: 3600,
    confirmationDelaySeconds: 172800,
  };
  const analystId = crypto.randomUUID();
  const analystCriteria =
    "Automatic rule: cg_reach_close. Only CoinGecko Analyst USD closing prices (hourly for the saved coin ID; one-second for the pinned pool) and the original target/deadline decide this prediction; no additional invalidation conditions. Candles are evaluated after a 48-hour confirmation delay.";
  await as(
    "authenticated",
    a,
    `INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,settlement_rule,verification_reference)
    VALUES($1,$2,'Solana','SOL','Bullish','Analyst policy original fingerprint',repeat('Original research ',8),7,'1 month','100',$3,now()+interval '1 month','solana','cg_reach_close',$4)`,
    [analystId, a, analystCriteria, analystRef],
  );
  const analystProof = (await as("authenticated", a, unifiedRead, [analystId])).rows[0].proof;
  const analystSnapshot = JSON.parse(analystProof.snapshot_text);
  assert.deepEqual(analystSnapshot.verificationPolicy, {
    version: 2,
    provider: "coingecko",
    plan: "analyst",
    intervalSeconds: 3600,
    confirmationDelaySeconds: 172800,
    reference: analystRef,
  });
  assert.equal(
    analystProof.content_hash,
    createHash("sha256").update(analystProof.snapshot_text, "utf8").digest("hex"),
  );
  await assert.rejects(
    db.query("UPDATE theses SET verification_reference=$1 WHERE id=$2", [
      { ...analystRef, intervalSeconds: 14400 },
      analystId,
    ]),
    /immutable/,
  );
  assert.equal(
    (await as("authenticated", a, unifiedRead, [analystId])).rows[0].proof.content_hash,
    analystProof.content_hash,
  );
  const analystPaidId = crypto.randomUUID();
  await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
    analystPaidId,
    {
      access_type: "premium",
      unlock_price_atomic: "1000000",
      public_preview: "Public preview of a new Analyst-policy protected original.",
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "Protected Analyst policy fingerprint",
      reasoning: "ANALYST_PRIVATE_ORIGINAL confidential research. ".repeat(3),
      conviction: 7,
      horizon: "1 month",
      invalidation: "Private original invalidation criteria",
      target: "100",
      evidence: [],
      image_paths: [],
    },
  ]);
  const analystPaidProof = (await as("authenticated", a, unifiedRead, [analystPaidId])).rows[0]
    .proof;
  assert(analystPaidProof.snapshot_text.includes("ANALYST_PRIVATE_ORIGINAL"));
  assert.equal(
    JSON.parse(analystPaidProof.snapshot_text).verificationPolicy.confirmationDelaySeconds,
    172800,
  );
  assert.equal((await as("authenticated", b, unifiedRead, [analystPaidId])).rows[0].proof, null);
  const publicAnalystCommitment = (await as("anon", null, publicCommitment, [analystPaidId]))
    .rows[0].proof;
  assert.equal(publicAnalystCommitment.content_hash, analystPaidProof.content_hash);
  assert(!JSON.stringify(publicAnalystCommitment).includes("ANALYST_PRIVATE_ORIGINAL"));
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM thesis_private.settlement_jobs WHERE thesis_id=$1",
        [analystPaidId],
      )
    ).rows[0].n,
    0,
  );

  {
    // New paid policies are private, atomic and forward-only.
    const oldRows = JSON.stringify((await db.query("SELECT * FROM theses ORDER BY id")).rows);
    const oldProofs = JSON.stringify(
      (await db.query("SELECT * FROM thesis_publication_proofs ORDER BY thesis_id")).rows,
    );
    await migration("_paid_automatic_settlement.sql");
    assert.equal(
      JSON.stringify((await db.query("SELECT * FROM theses ORDER BY id")).rows),
      oldRows,
    );
    assert.equal(
      JSON.stringify(
        (await db.query("SELECT * FROM thesis_publication_proofs ORDER BY thesis_id")).rows,
      ),
      oldProofs,
    );
    const paidData = {
      access_type: "premium",
      unlock_price_atomic: "1000000",
      public_preview: "A public preview of protected automatic Analyst research.",
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "Protected automatic grading original",
      reasoning: "PRIVATE_ANALYST_RESEARCH ".repeat(5),
      conviction: 7,
      horizon: "1 month",
      invalidation: analystCriteria,
      target: "125",
      market_token_id: "solana",
      evidence: [],
      image_paths: [],
      settlement_rule: "cg_reach_close",
      verification_reference: analystRef,
    };
    const automaticPaid = crypto.randomUUID();
    await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
      automaticPaid,
      paidData,
    ]);
    const priorStats = (await as("anon", null, "SELECT * FROM thesis_profile_stats($1)", [a]))
      .rows[0];
    const publicRow = (await as("anon", null, "SELECT * FROM theses WHERE id=$1", [automaticPaid]))
      .rows[0];
    assert.equal(publicRow.target, null);
    assert.equal(publicRow.target_price, null);
    assert.equal(publicRow.settlement_rule, null);
    assert.equal(publicRow.verification_reference, null);
    assert(!publicRow.reasoning.includes("PRIVATE_ANALYST_RESEARCH"));
    assert.equal(
      (await as("anon", null, "SELECT thesis_settlement_status($1) AS status", [automaticPaid]))
        .rows[0].status,
      null,
    );
    assert.equal(
      (
        await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [
          automaticPaid,
        ])
      ).rows[0].result,
      null,
    );
    const reader = (
      await as("authenticated", a, "SELECT read_protected_settlement($1) AS result", [
        automaticPaid,
      ])
    ).rows[0].result;
    assert.equal(Number(reader.record.target_price), 125);
    assert.equal(reader.automatic.rule, "cg_reach_close");
    assert.equal(reader.automatic.reference.confirmationDelaySeconds, 172800);
    const frozen = (await as("authenticated", a, unifiedRead, [automaticPaid])).rows[0].proof;
    assert(frozen.original_matches);
    assert.equal(
      JSON.parse(JSON.parse(frozen.snapshot_text).protectedOriginal).gradingPolicy.reference
        .intervalSeconds,
      3600,
    );
    await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
      automaticPaid,
      paidData,
    ]);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM thesis_private.settlement_jobs WHERE thesis_id=$1",
          [automaticPaid],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
        automaticPaid,
        { ...paidData, target: "999" },
      ]),
      /different content/,
    );
    await assert.rejects(
      as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
        analystPaidId,
        paidData,
      ]),
      /different content/,
    );
    for (const reference of [
      { ...analystRef, intervalSeconds: 14400 },
      { ...analystRef, confirmationDelaySeconds: 0 },
      { ...analystRef, coinId: "bitcoin" },
    ])
      await assert.rejects(
        as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
          crypto.randomUUID(),
          { ...paidData, verification_reference: reference },
        ]),
        /Analyst automatic/,
      );
    await assert.rejects(
      as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
        crypto.randomUUID(),
        { ...paidData, invalidation: "Other conditions cannot be silently ignored" },
      ]),
      /canonical criteria/,
    );
    for (const role of ["anon", "authenticated", "service_role"])
      await assert.rejects(
        as(
          role,
          role === "authenticated" ? a : null,
          "SELECT * FROM thesis_private.paid_settlement_terms",
        ),
        /permission denied/,
      );
    await assert.rejects(
      db.query(
        "UPDATE thesis_private.paid_settlement_terms SET target_price=999 WHERE thesis_id=$1",
        [automaticPaid],
      ),
      /immutable/,
    );
    assert.equal(
      (
        await as("authenticated", a, "SELECT read_protected_settlement($1) AS result", [
          analystPaidId,
        ])
      ).rows[0].result,
      null,
    );
    // Fixtures backdate NEW test publications only, to exercise the real 48-hour worker boundary.
    await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
    await db.query(
      "UPDATE public.theses SET created_at=date_trunc('hour',now())-interval '72 hours',expires_at=date_trunc('hour',now())+interval '1 day' WHERE id=$1",
      [automaticPaid],
    );
    await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
    await db.query(
      "UPDATE thesis_private.settlement_jobs SET cursor_at=date_trunc('hour',now())-interval '72 hours',next_check=now()-interval '1 hour' WHERE thesis_id=$1",
      [automaticPaid],
    );
    const jobs = (await as("service_role", null, "SELECT thesis_claim_settlements() AS jobs"))
      .rows[0].jobs;
    const job = jobs.find((j) => j.thesisId === automaticPaid);
    assert(job);
    const finish = Date.parse(job.end) / 1000;
    const source = `https://pro-api.coingecko.com/api/v3/coins/solana/ohlc/range?vs_currency=usd&from=${Date.parse(job.start) / 1000}&to=${finish}&interval=hourly`;
    await assert.rejects(
      as("service_role", null, "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4)", [
        automaticPaid,
        job.lease,
        [[Math.floor(Date.now() / 3600000) * 3600, 120, 130, 110, 126]],
        source,
      ]),
      /confirmed leased window/,
    );
    const settled = (
      await as(
        "service_role",
        null,
        "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4) AS result",
        [automaticPaid, job.lease, [[finish, 120, 130, 110, 126]], source],
      )
    ).rows[0].result;
    assert.equal(settled.outcome, "correct");
    const finalPublic = (
      await as("anon", null, "SELECT * FROM theses WHERE id=$1", [automaticPaid])
    ).rows[0];
    assert.equal(finalPublic.prediction_outcome, "correct");
    const afterStats = (await as("anon", null, "SELECT * FROM thesis_profile_stats($1)", [a]))
      .rows[0];
    assert.equal(Number(afterStats.eligible), Number(priorStats.eligible) + 1);
    assert.equal(Number(afterStats.correct), Number(priorStats.correct) + 1);
    assert(finalPublic.resolution_source.endsWith(finalPublic.slug));
    assert(!JSON.stringify(finalPublic).includes("ohlc/range"));
    for (const [role, uid] of [
      ["anon", null],
      ["authenticated", b],
    ])
      assert.equal(
        (
          await as(role, uid, "SELECT * FROM thesis_settlement_evidence WHERE thesis_id=$1", [
            automaticPaid,
          ])
        ).rows.length,
        0,
      );
    const privateReceipt = (
      await as("authenticated", a, "SELECT read_protected_settlement($1) AS result", [
        automaticPaid,
      ])
    ).rows[0].result;
    assert.equal(privateReceipt.record.resolution_source, source);
    assert.equal(privateReceipt.receipt.candles[0][4], 126);
    await assert.rejects(
      as("service_role", null, "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4)", [
        automaticPaid,
        job.lease,
        [],
        source,
      ]),
      /lease/,
    );
    assert.equal(
      (await as("authenticated", a, unifiedRead, [automaticPaid])).rows[0].proof.content_hash,
      frozen.content_hash,
    );
    const superId = crypto.randomUUID();
    const { unlock_price_atomic, ...superData } = paidData;
    await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
      superId,
      { ...superData, access_type: "super" },
    ]);
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [superId]))
        .rows[0].result,
      null,
    );

    await assert.rejects(
      as(
        "authenticated",
        a,
        "INSERT INTO thesis_resolution_requests(thesis_id,author_id,claimed_outcome,explanation,evidence_url) VALUES($1,$2,'correct',repeat('I claim a manual outcome. ',3),'https://example.com/claim')",
        [superId, a],
      ),
      /Automatic paid predictions/,
    );
    // A purchase unlocks only that Premium version; membership unlocks Super until cancelled.
    await db.query(
      "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','paid-grading-purchase-test')",
      [b, automaticPaid],
    );
    assert.equal(
      (
        await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [
          automaticPaid,
        ])
      ).rows[0].result.receipt.candles[0][4],
      126,
    );
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_thesis($1) AS result", [automaticPaid]))
        .rows[0].result.settlement.automatic.rule,
      "cg_reach_close",
    );
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [superId]))
        .rows[0].result,
      null,
    );
    const paidMembership = crypto.randomUUID();
    await as(
      "service_role",
      null,
      "INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES($1,$2,$3,$4)",
      [paidMembership, a, b, plan],
    );
    await as(
      "service_role",
      null,
      "UPDATE thesis_commerce.creator_subscriptions SET status='active' WHERE id=$1",
      [paidMembership],
    );
    await as(
      "service_role",
      null,
      "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now()-interval '1 day',(now()-interval '1 day')+interval '1 month','paid-grading-membership-test')",
      [crypto.randomUUID(), paidMembership],
    );
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [superId]))
        .rows[0].result.automatic.rule,
      "cg_reach_close",
    );
    await as("authenticated", b, "SELECT cancel_creator_subscription($1)", [paidMembership]);
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_thesis($1) AS result", [superId]))
        .rows[0].result,
      null,
    );
    assert.equal(
      (await as("authenticated", b, "SELECT read_protected_settlement($1) AS result", [superId]))
        .rows[0].result,
      null,
    );
    assert.equal(
      (await as("anon", null, "SELECT * FROM thesis_profile_stats($1)", [a])).rows[0].eligible > 0,
      true,
    );
    async function paidFixture(rule, changes = {}) {
      const id = crypto.randomUUID();
      await as("authenticated", a, "SELECT * FROM publish_protected_thesis($1,$2,null)", [
        id,
        {
          ...paidData,
          settlement_rule: rule,
          invalidation: analystCriteria.replace("cg_reach_close", rule),
          ...changes,
        },
      ]);
      const step = changes.verification_reference?.intervalSeconds ?? 3600;
      const origin = Math.floor(Date.now() / 3600000) * 3600 - 72 * 3600;
      await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
      await db.query(
        "UPDATE public.theses SET created_at=to_timestamp($1),expires_at=to_timestamp($2) WHERE id=$3",
        [origin, origin + step * 3, id],
      );
      await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
      await db.query(
        "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1),next_check=now()-interval '1 hour' WHERE thesis_id=$2",
        [origin, id],
      );
      await db.query(
        "UPDATE thesis_private.settlement_jobs SET next_check=now()+interval '1 year' WHERE thesis_id<>$1",
        [id],
      );
      const job = (
        await as("service_role", null, "SELECT thesis_claim_settlements() AS jobs")
      ).rows[0].jobs.find((j) => j.thesisId === id);
      assert(job);
      return { id, job, origin, step };
    }
    const gap = await paidFixture("cg_reach_close");
    const gapUrl = `https://pro-api.coingecko.com/api/v3/coins/solana/ohlc/range?vs_currency=usd&from=${Date.parse(gap.job.start) / 1000}&to=${Date.parse(gap.job.end) / 1000}&interval=hourly`;
    assert.equal(
      (
        await as(
          "service_role",
          null,
          "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4) AS result",
          [gap.id, gap.job.lease, [[gap.origin + 3600, 100, 110, 90, 100]], gapUrl],
        )
      ).rows[0].result.state,
      "data_gap",
    );
    assert.equal(
      (await db.query("SELECT prediction_outcome FROM theses WHERE id=$1", [gap.id])).rows[0]
        .prediction_outcome,
      null,
    );
    const deadline = await paidFixture("cg_deadline_close");
    const deadlineUrl = `https://pro-api.coingecko.com/api/v3/coins/solana/ohlc/range?vs_currency=usd&from=${Date.parse(deadline.job.start) / 1000}&to=${Date.parse(deadline.job.end) / 1000}&interval=hourly`;
    assert.equal(
      (
        await as(
          "service_role",
          null,
          "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4) AS result",
          [
            deadline.id,
            deadline.job.lease,
            [[deadline.origin + 10800, 100, 110, 90, 100]],
            deadlineUrl,
          ],
        )
      ).rows[0].result.outcome,
      "incorrect",
    );
    const poolRef = {
      provider: "coingecko",
      version: 2,
      kind: "pool",
      network: "solana",
      token: "So11111111111111111111111111111111111111112",
      pool: "11111111111111111111111111111112",
      side: "base",
      intervalSeconds: 1,
      confirmationDelaySeconds: 172800,
    };
    const poolPaid = await paidFixture("cg_deadline_close", {
      market_token_id: undefined,
      market_identity: { network: "solana", address: poolRef.token },
      verification_reference: poolRef,
      position: "Bearish",
    });
    const poolEnd = Date.parse(poolPaid.job.end) / 1000;
    const poolUrl = `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${poolRef.pool}/ohlcv/second?aggregate=1&limit=1000&currency=usd&token=${poolRef.token}&before_timestamp=${poolEnd - 1}&include_empty_intervals=false`;
    assert.equal(
      (
        await as(
          "service_role",
          null,
          "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4) AS result",
          [poolPaid.id, poolPaid.job.lease, [[poolEnd, 125, 130, 90, 100, 10]], poolUrl],
        )
      ).rows[0].result.outcome,
      "correct",
    );
    // Legacy Coinbase claiming/recording still follows its original path (no policy substitution).
    assert.equal(
      (await as("anon", null, "SELECT thesis_settlement_status($1) AS result", [thesis.id])).rows[0]
        .result.rule,
      null,
    );
    // Both free Analyst and preserved Coinbase rules still evaluate through the unchanged RPC contracts.
    const freeAfter = (
      await as(
        "authenticated",
        a,
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,settlement_rule,verification_reference)
     VALUES($1,'Solana','SOL','Bullish','Free Analyst after private grading',repeat('research ',8),7,'1 month','125',$2,now()+interval '1 month','solana','cg_reach_close',$3) RETURNING id`,
        [a, analystCriteria, analystRef],
      )
    ).rows[0].id;
    for (const [id, step] of [
      [freeAfter, 3600],
      [legacyOracle, 60],
    ]) {
      const origin = Math.floor(Date.now() / 3600000) * 3600 - 72 * 3600;
      await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
      await db.query(
        "UPDATE theses SET created_at=to_timestamp($1),expires_at=to_timestamp($2) WHERE id=$3",
        [origin, origin + step * 3, id],
      );
      await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
      await db.query(
        "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1),next_check=now()-interval '1 hour' WHERE thesis_id=$2",
        [origin, id],
      );
      await db.query(
        "UPDATE thesis_private.settlement_jobs SET next_check=now()+interval '1 year' WHERE thesis_id<>$1",
        [id],
      );
      const job = (
        await as("service_role", null, "SELECT thesis_claim_settlements() AS jobs")
      ).rows[0].jobs.find((j) => j.thesisId === id);
      assert(job);
      if (step === 3600) {
        const source = `https://pro-api.coingecko.com/api/v3/coins/solana/ohlc/range?vs_currency=usd&from=${Date.parse(job.start) / 1000}&to=${Date.parse(job.end) / 1000}&interval=hourly`;
        assert.equal(
          (
            await as(
              "service_role",
              null,
              "SELECT thesis_record_coingecko_settlement($1,$2,$3,$4) AS result",
              [id, job.lease, [[origin + 3600, 125, 130, 120, 126]], source],
            )
          ).rows[0].result.outcome,
          "correct",
        );
        assert.equal(
          (
            await as("anon", null, "SELECT * FROM thesis_settlement_evidence WHERE thesis_id=$1", [
              id,
            ])
          ).rows.length,
          1,
        );
      } else {
        assert.equal(job.product, "SOL-USD");
        assert.equal(
          (
            await as("service_role", null, "SELECT thesis_record_settlement($1,$2,$3) AS result", [
              id,
              job.lease,
              [[origin, 90, 130, 100, 126, 10]],
            ])
          ).rows[0].result.outcome,
          "correct",
        );
      }
    }
    console.log("Paid automatic settlement privacy, policy, lease and proof checks passed");
  }
  console.log("Thesis devnet and automatic mainnet publication proof database checks passed");
} finally {
  await db.close();
}
