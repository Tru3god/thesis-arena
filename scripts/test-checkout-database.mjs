import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Keypair } from "@solana/web3.js";
const db = new PGlite();
const [a, b, c, d] = Array.from({ length: 4 }, () => crypto.randomUUID());
const [sa, sb, sc, sd] = Array.from({ length: 4 }, () => crypto.randomUUID());
const [wa, wb, wc, wd] = Array.from({ length: 4 }, () => Keypair.generate().publicKey.toBase58());
const chain = Keypair.generate().publicKey.toBase58(),
  origin = "https://thesis.example";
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
const service = (fn) => as(null, fn, "service_role");
const begin = (user, session, wallet, nonce = "a".repeat(64), id = crypto.randomUUID()) =>
  service(() =>
    db.query("SELECT * FROM begin_wallet_challenge($1,$2,$3,$4,$5,$6,$7)", [
      id,
      user,
      session,
      chain,
      origin,
      wallet,
      nonce,
    ]),
  );
const confirm = (challenge, user, session) =>
  service(() =>
    db.query("SELECT confirm_wallet_challenge($1,$2,$3,$4) AS id", [
      challenge,
      user,
      session,
      "f".repeat(64),
    ]),
  );
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    `CREATE ROLE service_role BYPASSRLS; CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id)); CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text,metadata jsonb); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`,
  );
  const files = (await readdir("supabase/migrations")).filter((n) => n.endsWith(".sql")).sort();
  const migration = files.find((n) => n.endsWith("_wallet_purchase_intents.sql"));
  for (const file of files.filter((n) => n < migration))
    await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2),($3),($4)", [a, b, c, d]);
  await db.query("INSERT INTO auth.sessions VALUES($1,$2),($3,$4),($5,$6),($7,$8)", [
    sa,
    a,
    sb,
    b,
    sc,
    c,
    sd,
    d,
  ]);
  const thesis = (
    await as(a, () =>
      db.query(
        "INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,'Solana','SOL','Bullish','A researched prediction',repeat('r',50),7,'1 month','Original price criteria') RETURNING *",
        [a],
      ),
    )
  ).rows[0];
  const version = crypto.randomUUID(),
    offer = crypto.randomUUID();
  await as(a, () =>
    db.query("SELECT create_research_version($1,$2,'Notes',repeat('private',20),'{}')", [
      version,
      thesis.id,
    ]),
  );
  await as(a, () =>
    db.query("SELECT create_research_offer($1,$2,'Public offer','solana-usdc','10000001')", [
      offer,
      version,
    ]),
  );
  const preserved = (await db.query("SELECT * FROM research_offers")).rows;
  const preflight = (
    await db.query(await readFile("supabase/check_wallet_purchase_intents.sql", "utf8"))
  ).rows[0];
  assert.ok(
    Object.values(preflight).every((v) => v === true),
    JSON.stringify(preflight),
  );
  await db.exec(await readFile("supabase/migrations/" + migration, "utf8"));
  const verification = (
    await db.query(await readFile("supabase/verify_wallet_purchase_intents.sql", "utf8"))
  ).rows[0];
  assert.ok(
    Object.values(verification).every((v) => v === true),
    JSON.stringify(verification),
  );
  assert.deepEqual((await db.query("SELECT * FROM research_offers")).rows, preserved);
  assert.deepEqual(
    (await db.query("SELECT * FROM theses WHERE id=$1", [thesis.id])).rows[0],
    thesis,
  );
  await assert.rejects(begin(b, sa, wb), /session ended/);
  const ca = (await begin(a, sa, wa)).rows[0];
  assert.ok(ca.message.startsWith("thesis.example requests verification"));
  assert.ok(ca.message.includes("Network: solana:" + chain));
  assert.ok(ca.message.endsWith("It does not authorize payments or withdrawals."));
  await confirm(ca.id, a, sa);
  await assert.rejects(confirm(ca.id, a, sa), /already used/);
  const cb = (await begin(b, sb, wb, "b".repeat(64))).rows[0];
  assert.equal(
    (await service(() => db.query("SELECT * FROM read_wallet_challenge($1,$2,$3)", [cb.id, c, sc])))
      .rows.length,
    0,
  );
  await assert.rejects(confirm(cb.id, c, sc), /expired or already used/);
  await confirm(cb.id, b, sb);
  await assert.rejects(begin(c, sc, wc, "b".repeat(64)), /unique/);
  const stolen = (await begin(c, sc, wb, "c".repeat(64))).rows[0];
  await assert.rejects(confirm(stolen.id, c, sc), /unique/);
  const replacement = (await begin(b, sb, wc, "d".repeat(64))).rows[0];
  await assert.rejects(confirm(replacement.id, b, sb), /replacement/);
  for (const table of [
    "wallet_challenges",
    "wallet_bindings",
    "wallet_proofs",
    "purchase_intents",
  ]) {
    for (const role of ["anon", "authenticated", "service_role"])
      await assert.rejects(
        as(b, () => db.query("SELECT * FROM thesis_commerce." + table), role),
        /permission denied/,
      );
    assert.equal(
      (
        await db.query("SELECT relrowsecurity FROM pg_class WHERE oid=$1::regclass", [
          "thesis_commerce." + table,
        ])
      ).rows[0].relrowsecurity,
      true,
    );
  }
  for (const role of ["anon", "authenticated"])
    await assert.rejects(
      as(
        b,
        () =>
          db.query("SELECT * FROM begin_wallet_challenge($1,$2,$3,$4,$5,$6,$7)", [
            crypto.randomUUID(),
            b,
            sb,
            chain,
            origin,
            wb,
            "e".repeat(64),
          ]),
        role,
      ),
      /permission denied/,
    );
  await assert.rejects(
    db.query("UPDATE thesis_commerce.wallet_bindings SET wallet=$1 WHERE user_id=$2", [wc, b]),
    /immutable/,
  );
  const deployment = crypto.randomUUID(),
    intent = crypto.randomUUID();
  const create = (id = intent, user = b, session = sb, oid = offer, did = deployment) =>
    service(() =>
      db.query("SELECT * FROM create_purchase_intent($1,$2,$3,$4,$5)", [
        id,
        user,
        session,
        oid,
        did,
      ]),
    );
  await assert.rejects(create(), /not configured/);
  await db.query(
    "INSERT INTO thesis_commerce.escrow_deployments(id,network,chain_reference,program_address,asset_id,source_digest) VALUES($1,'solana',$2,$3,'solana-usdc',$4)",
    [deployment, chain, Keypair.generate().publicKey.toBase58(), "e".repeat(64)],
  );
  await assert.rejects(create(crypto.randomUUID(), d, sd), /must verify wallets/);
  const first = (await create()).rows[0];
  assert.equal(first.gross_atomic, "10000001");
  assert.equal(first.platform_fee_bps, 1000);
  assert.equal(first.payer_wallet, wb);
  assert.equal(first.creator_wallet, wa);
  assert.equal(first.version_id, version);
  assert.deepEqual((await create()).rows[0], first);
  await assert.rejects(create(intent, c, sc), /Request ID already used/);
  await assert.rejects(create(crypto.randomUUID()), /active intent/);
  await assert.rejects(create(crypto.randomUUID(), a, sa), /another creator/);
  await assert.rejects(create(crypto.randomUUID(), b, sa), /session ended/);
  await assert.rejects(
    db.query("UPDATE thesis_commerce.purchase_intents SET gross_atomic=1 WHERE id=$1", [intent]),
    /immutable/,
  );
  const expiredIntent = crypto.randomUUID();
  await db.query(
    "INSERT INTO thesis_commerce.purchase_intents SELECT $1,buyer_id,session_id,offer_id,version_id,creator_id,asset_id,buyer_binding_id,creator_binding_id,deployment_id,payer_wallet,creator_wallet,gross_atomic,platform_fee_bps,now()-interval '20 minutes',now()-interval '10 minutes' FROM thesis_commerce.purchase_intents WHERE id=$2",
    [expiredIntent, intent],
  );
  await assert.rejects(create(expiredIntent), /intent expired/);
  const expiredChallenge = crypto.randomUUID();
  await db.query(
    "INSERT INTO thesis_commerce.wallet_challenges SELECT $1,$2,$3,network,chain_reference,origin,$4,$5,message,now()-interval '30 minutes',now()-interval '25 minutes' FROM thesis_commerce.wallet_challenges WHERE id=$6",
    [expiredChallenge, c, sc, wc, "f".repeat(64), ca.id],
  );
  await assert.rejects(confirm(expiredChallenge, c, sc), /expired/);
  const staleBinding = (
    await db.query(
      "INSERT INTO thesis_commerce.wallet_bindings(user_id,network,chain_reference,wallet) VALUES($1,'solana',$2,$3) RETURNING id",
      [c, chain, wc],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO thesis_commerce.wallet_proofs VALUES($1,$2,$3,now()-interval '20 minutes')",
    [expiredChallenge, staleBinding, "f".repeat(64)],
  );
  await assert.rejects(create(crypto.randomUUID(), c, sc), /Verify your wallet again/);
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.purchase_intents WHERE id=$1", [intent]),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.wallet_bindings WHERE user_id=$1", [b]),
    /immutable/,
  );
  const checkoutMigration = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_verified_checkout.sql"),
  );
  const oldOffers = (await db.query("SELECT * FROM research_offers")).rows;
  const preflightCheckout = (
    await db.query(await readFile("supabase/check_verified_checkout.sql", "utf8"))
  ).rows[0];
  assert.ok(
    Object.values(preflightCheckout).every((v) => v === true),
    JSON.stringify(preflightCheckout),
  );
  await db.exec(await readFile("supabase/migrations/" + checkoutMigration, "utf8"));
  const verifyCheckout = (
    await db.query(await readFile("supabase/verify_verified_checkout.sql", "utf8"))
  ).rows[0];
  assert.ok(
    Object.values(verifyCheckout).every((v) => v === true),
    JSON.stringify(verifyCheckout),
  );
  assert.deepEqual((await db.query("SELECT * FROM research_offers")).rows, oldOffers);
  for (const table of [
    "checkout_orders",
    "checkout_authorizations",
    "checkout_evidence",
    "checkout_submissions",
    "checkout_checks",
  ]) {
    for (const role of ["anon", "authenticated", "service_role"])
      await assert.rejects(
        as(b, () => db.query("SELECT * FROM thesis_commerce." + table), role),
        /permission denied/,
      );
    assert.equal(
      (
        await db.query("SELECT relrowsecurity FROM pg_class WHERE oid=$1::regclass", [
          "thesis_commerce." + table,
        ])
      ).rows[0].relrowsecurity,
      true,
    );
  }
  const ctx = () =>
    service(() => db.query("SELECT checkout_context($1,$2,$3) AS data", [intent, b, sb]));
  await assert.rejects(
    service(() => db.query("SELECT checkout_context($1,$2,$3)", [intent, c, sc])),
    /not found/,
  );
  const context = (await ctx()).rows[0].data;
  const expected = {
    offerId: offer,
    buyerId: b,
    payer: wb,
    creator: wa,
    payerSource: wc,
    grossAtomic: first.gross_atomic,
    expiresAt: Math.floor(new Date(first.expires_at).getTime() / 1000),
    buyerCommitment: "1".repeat(64),
    editionCommitment: "2".repeat(64),
    offerCommitment: "3".repeat(64),
    orderNonce: "4".repeat(64),
    deployment: {
      id: deployment,
      genesisHash: chain,
      program: context.deployment.program_address,
      mint: context.asset.token_address,
    },
  };
  const hash = "a".repeat(64);
  const save = (e = expected) =>
    service(() =>
      db.query("SELECT save_checkout_order($1,$2,$3,$4,$5) AS data", [
        intent,
        b,
        sb,
        JSON.stringify(e),
        hash,
      ]),
    );
  await assert.rejects(save(), /not enabled/);
  await db.query(
    "UPDATE thesis_commerce.escrow_deployments SET ingestion_enabled=true,audit_reference='DISPOSABLE TEST ONLY' WHERE id=$1",
    [deployment],
  );
  await assert.rejects(save({ ...expected, payer: wc }), /differs/);
  const order = (await save()).rows[0].data;
  assert.deepEqual((await save()).rows[0].data, order);
  const blockhash = Keypair.generate().publicKey.toBase58(),
    wire = Buffer.alloc(200, 1).toString("base64");
  const digest = (await import("node:crypto"))
    .createHash("sha256")
    .update(Buffer.from(wire, "base64"))
    .digest("hex");
  const auth = (bh = blockhash, dg = digest) =>
    service(() =>
      db.query("SELECT save_checkout_authorization($1,$2,$3,$4,123,$5,$6)", [
        intent,
        b,
        sb,
        bh,
        wire,
        dg,
      ]),
    );
  await assert.rejects(auth(blockhash, "f".repeat(64)), /check constraint/);
  await auth();
  await auth();
  const sig = (await import("bs58")).default.encode(Buffer.alloc(64, 1));
  await service(() =>
    db.query("SELECT save_checkout_submission($1,$2,$3,$4,$5,$6)", [
      intent,
      b,
      sb,
      sig,
      blockhash,
      wire,
    ]),
  );
  const pending = (await service(() => db.query("SELECT checkout_pending($1,$2) AS data", [b, sb])))
    .rows[0].data;
  assert.deepEqual(pending, [{ intentId: intent, signature: sig }]);
  assert.deepEqual(
    (await service(() => db.query("SELECT checkout_pending($1,$2) AS data", [c, sc]))).rows[0].data,
    [],
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM research_entitlements")).rows[0].n,
    0,
  );
  for (let n = 0; n < 12; n++)
    await service(() => db.query("SELECT begin_checkout_check($1,$2,$3)", [intent, b, sb]));
  await assert.rejects(
    service(() => db.query("SELECT begin_checkout_check($1,$2,$3)", [intent, b, sb])),
    /Too many/,
  );
  for (let n = 0; n < 4; n++) await auth(Keypair.generate().publicKey.toBase58());
  await assert.rejects(auth(Keypair.generate().publicKey.toBase58()), /Too many/);
  const evidence = {
    format: "THESIS_SOLANA_RECEIPT_V1",
    orderDigest: hash,
    grossAtomic: first.gross_atomic,
    genesisHash: chain,
    program: context.deployment.program_address,
    mint: context.asset.token_address,
    recentBlockhash: blockhash,
    signature: sig,
    instructionIndex: 0,
    receipt: Keypair.generate().publicKey.toBase58(),
    slot: 100,
    blockhash: Keypair.generate().publicKey.toBase58(),
  };
  const settle = (e = evidence, user = b, session = sb) =>
    service(() =>
      db.query("SELECT settle_checkout($1,$2,$3,$4) AS id", [
        intent,
        user,
        session,
        JSON.stringify(e),
      ]),
    );
  await assert.rejects(settle(evidence, c, sc), /not found/);
  await assert.rejects(settle({ ...evidence, grossAtomic: "1" }), /differs/);
  const receipt = (await settle()).rows[0].id;
  assert.equal((await settle()).rows[0].id, receipt);
  await assert.rejects(settle({ ...evidence, slot: 101 }), /Different evidence/);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM research_entitlements WHERE buyer_id=$1 AND version_id=$2",
        [b, version],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM thesis_commerce.escrow_journal WHERE receipt_id=$1",
        [receipt],
      )
    ).rows[0].n,
    3,
  );
  assert.deepEqual(
    (await service(() => db.query("SELECT checkout_pending($1,$2) AS data", [b, sb]))).rows[0].data,
    [],
  );
  await db.query(
    "UPDATE thesis_commerce.escrow_deployments SET ingestion_enabled=false WHERE id=$1",
    [deployment],
  );
  await db.query("DELETE FROM auth.sessions WHERE id=$1", [sb]);
  const freshSession = crypto.randomUUID();
  await db.query("INSERT INTO auth.sessions VALUES($1,$2)", [freshSession, b]);
  assert.equal((await settle(evidence, b, freshSession)).rows[0].id, receipt);
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.checkout_evidence WHERE intent_id=$1", [intent]),
    /immutable/,
  );
  const v = crypto.randomUUID(),
    of = crypto.randomUUID();
  const listing = (price = "not-price") =>
    as(a, () =>
      db.query(
        "SELECT create_research_listing($1,$2,$3,'New edition',repeat('private',20),'Offer',$4)",
        [v, of, thesis.id, price],
      ),
    );
  await assert.rejects(listing(), /atomic/);
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM research_versions WHERE id=$1", [v])).rows[0].n,
    0,
  );
  await listing("1000000");
  await listing("1000000");
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM research_versions WHERE id=$1", [v])).rows[0].n,
    1,
  );
  console.log(
    "Checkout SQL: preserved data, private immutable orders, signing authorization bounds, private recoverable submissions, verification rate limits, atomic evidence/accounting/access, replay rejection, new-session reconciliation and atomic creator listing passed.",
  );
} finally {
  await db.close();
}
