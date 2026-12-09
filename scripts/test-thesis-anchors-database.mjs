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
  console.log("Thesis devnet and automatic mainnet publication proof database checks passed");
} finally {
  await db.close();
}
