import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

export async function verifyCommerceFeeMigration(db, f) {
  const {
    as,
    a,
    b,
    c,
    sidB,
    sidC,
    paidData,
    publishPaid,
    prepareDirect,
    directQuote,
    settleDirect,
  } = f;
  const tables = [
    "public.thesis_tips",
    "public.research_payments",
    "thesis_commerce.escrow_receipts",
    "thesis_commerce.subscription_renewal_agreements",
  ];
  const snapshot = async () =>
    Promise.all(
      tables.map(
        async (t) =>
          (await db.query(`SELECT to_jsonb(x)-'fee_policy' AS r FROM ${t} x ORDER BY id`)).rows,
      ),
    );
  const pendingOriginal = crypto.randomUUID(),
    pendingPayment = crypto.randomUUID();
  await publishPaid(a, pendingOriginal, { ...paidData, image_paths: [] });
  await prepareDirect(
    b,
    sidB,
    pendingPayment,
    "premium",
    pendingOriginal,
    directQuote(pendingPayment, "premium", pendingOriginal, b),
  );
  const before = await snapshot();
  const file = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_commerce_capped_usdc_fees.sql"),
  );
  await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  assert.deepEqual(await snapshot(), before, "existing receipts and authorisations are unchanged");
  for (const t of tables)
    assert.equal(
      (await db.query(`SELECT count(*)::int n FROM ${t} WHERE fee_policy<>'legacy-10pct'`)).rows[0]
        .n,
      0,
    );
  await settleDirect(b, sidB, pendingPayment, "7".repeat(88));
  assert.deepEqual(
    (
      await db.query(
        "SELECT creator_atomic::text,platform_atomic::text,fee_policy,status FROM research_payments WHERE id=$1",
        [pendingPayment],
      )
    ).rows[0],
    {
      creator_atomic: "1800000",
      platform_atomic: "200000",
      fee_policy: "legacy-10pct",
      status: "confirmed",
    },
  );
  for (const [gross, fee] of [
    ["100000", "1000"],
    ["1000000", "10000"],
    ["5000000", "50000"],
    ["10000000", "100000"],
    ["25000000", "100000"],
  ]) {
    assert.equal(
      (
        await db.query(
          "SELECT thesis_commerce.commerce_fee($1,'usdc-1pct-cap-0.10-v1')::text fee",
          [gross],
        )
      ).rows[0].fee,
      fee,
    );
  }
  await assert.rejects(
    db.query("SELECT thesis_commerce.commerce_fee(1000000,'arbitrary')"),
    /Unknown fee/,
  );
  await assert.rejects(
    as(null, () => db.query("SELECT thesis_commerce.commerce_fee(1000000,'legacy-10pct')")),
    /permission denied/,
  );
  const service = (fn) => as(null, fn, "service_role");
  // One real schema tip with new arithmetic; reject forged and mislabeled splits.
  const tip = crypto.randomUUID();
  const thesis = (
    await db.query(
      "SELECT id FROM theses WHERE author_id=$1 AND NOT is_demo AND status IN ('published','resolved') ORDER BY created_at LIMIT 1",
      [a],
    )
  ).rows[0].id;
  const wallet = async (u) =>
    (
      await db.query(
        "SELECT address FROM user_embedded_wallets WHERE user_id=$1 AND chain_type='solana'",
        [u],
      )
    ).rows[0].address;
  const payerWallet = await wallet(b),
    creatorWallet = await wallet(a);
  const insertTip = (id, fee = "1000", policy = "usdc-1pct-cap-0.10-v1") =>
    service(() =>
      db.query(
        `INSERT INTO thesis_tips(id,thesis_id,payer_id,creator_id,session_id,creator_handle,payer_address,creator_address,treasury_address,gross_atomic,creator_atomic,platform_atomic,quote,message_digest,expires_at,fee_policy) VALUES($1,$2,$3,$4,$5,'alice',$6,$7,$8,100000,100000-$9::bigint,$9,jsonb_build_object('feePolicy',$10::text),repeat('a',64),now()+interval '1 minute',$10)`,
        [id, thesis, b, a, sidB, payerWallet, creatorWallet, "D".repeat(32), fee, policy],
      ),
    );
  await insertTip(tip);
  await assert.rejects(insertTip(crypto.randomUUID(), "10000"), /check constraint/);
  await assert.rejects(insertTip(crypto.randomUUID(), "1000", "legacy-10pct"), /check constraint/);
  await assert.rejects(
    service(() => db.query("UPDATE thesis_tips SET fee_policy='legacy-10pct' WHERE id=$1", [tip])),
    /immutable/,
  );
  // New offer + direct purchase gets capped arithmetic and remains idempotent.
  const premium = crypto.randomUUID();
  await publishPaid(a, premium, { ...paidData, unlock_price_atomic: "25000000", image_paths: [] });
  const offer = (
    await db.query("SELECT platform_fee_bps FROM research_offers WHERE id=$1", [premium])
  ).rows[0];
  assert.equal(offer.platform_fee_bps, 100);
  const id = crypto.randomUUID();
  const quote = {
    ...directQuote(id, "premium", premium, b, "25000000"),
    creator: "24900000",
    platform: "100000",
    feePolicy: "usdc-1pct-cap-0.10-v1",
  };
  await assert.rejects(
    prepareDirect(b, sidB, id, "premium", premium, {
      ...quote,
      platform: "250000",
      creator: "24750000",
    }),
    /terms changed/,
  );
  await prepareDirect(b, sidB, id, "premium", premium, quote);
  await prepareDirect(b, sidB, id, "premium", premium, quote);
  await settleDirect(b, sidB, id, "8".repeat(88));
  assert.deepEqual(
    (
      await db.query(
        "SELECT creator_atomic::text,platform_atomic::text,fee_policy,status FROM research_payments WHERE id=$1",
        [id],
      )
    ).rows[0],
    {
      creator_atomic: "24900000",
      platform_atomic: "100000",
      fee_policy: "usdc-1pct-cap-0.10-v1",
      status: "confirmed",
    },
  );
  await assert.rejects(
    db.query("UPDATE research_payments SET fee_policy='legacy-10pct' WHERE id=$1", [id]),
    /immutable/,
  );
  // Subscription price and fresh explicit renewal consent use the new policy.
  const current = (
    await db.query(
      "SELECT id FROM thesis_commerce.creator_subscriptions WHERE subscriber_id=$1 AND creator_id=$2 AND status<>'cancelled'",
      [c, a],
    )
  ).rows;
  for (const s of current)
    await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [s.id]));
  const plan = crypto.randomUUID();
  await as(a, () => db.query("SELECT set_creator_subscription_price($1,'25000000')", [plan]));
  const sub = crypto.randomUUID();
  await prepareDirect(c, sidC, sub, "subscription", plan, {
    ...directQuote(sub, "subscription", plan, c, "25000000"),
    creator: "24900000",
    platform: "100000",
    feePolicy: "usdc-1pct-cap-0.10-v1",
  });
  await settleDirect(c, sidC, sub, "9".repeat(88));
  await db.query(
    "INSERT INTO thesis_commerce.subscription_renewal_agreements(id,subscription_id,plan_id,amount_atomic,platform_fee_bps,fee_policy) VALUES($1,$2,$3,25000000,1000,'legacy-10pct')",
    [crypto.randomUUID(), sub, plan],
  );
  await assert.rejects(
    service(() =>
      db.query("SELECT prepare_subscription_renewal_consent($1,$2,$3,$4,$5,$6,$7)", [
        c,
        sidC,
        sub,
        crypto.randomUUID(),
        "D".repeat(32),
        "billing-owner",
        "policy-owner",
      ]),
    ),
    /Fee policy upgraded/,
  );
  assert.equal(
    (await db.query("SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton"))
      .rows[0].enabled,
    false,
  );
  const consent = (
    await service(() =>
      db.query("SELECT prepare_subscription_renewal_consent_v2($1,$2,$3,$4,$5,$6,$7) AS a", [
        c,
        sidC,
        sub,
        crypto.randomUUID(),
        "D".repeat(32),
        "billing-owner",
        "policy-owner",
      ]),
    )
  ).rows[0].a;
  assert.equal(consent.fee_policy, "usdc-1pct-cap-0.10-v1");
  assert.equal(consent.platform_fee_bps, 100);
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.subscription_renewal_agreements SET fee_policy='legacy-10pct' WHERE subscription_id=$1",
      [sub],
    ),
    /immutable/,
  );
  console.log(
    "Versioned commerce fees: existing receipt preservation, exact capped tips and purchases, forged-split rejection, subscription consent and immutable fee policies passed.",
  );
}
