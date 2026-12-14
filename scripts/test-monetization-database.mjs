import { verifyCommerceFeeMigration } from "./verify-commerce-fee-migration.mjs";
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
    `CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text,metadata jsonb); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated; CREATE POLICY broadly_permissive ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);`,
  );
  const files = (await readdir("supabase/migrations")).sort();
  for (const name of files.filter(
    (x) =>
      x.endsWith(".sql") && x < files.find((name) => name.endsWith("_monetization_foundation.sql")),
  ))
    await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2),($3)", [a, b, c]);
  const make = () =>
    as(a, () =>
      db.query(
        `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,'Solana','SOL','Bullish','A researched prediction',repeat('r',50),7,'1 month','Original price criteria') RETURNING *`,
        [a],
      ),
    );
  const t = (await make()).rows[0];
  const preflight = (
    await db.query(await readFile("supabase/check_monetization_foundation.sql", "utf8"))
  ).rows[0];
  for (const [key, value] of Object.entries(preflight))
    if (key !== "database_name") assert.equal(value, true, key);
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((x) => x.endsWith("_monetization_foundation.sql")),
      "utf8",
    ),
  );
  const verified = (
    await db.query(await readFile("supabase/verify_monetization_foundation.sql", "utf8"))
  ).rows[0];
  for (const [key, value] of Object.entries(verified)) assert.equal(value, true, key);
  const assets = (await as(null, () => db.query("SELECT * FROM research_payment_assets()"))).rows;
  assert.deepEqual(
    assets.map((x) => x.network),
    ["base", "solana"],
  );
  assert.ok(assets.every((x) => x.symbol === "USDC" && x.decimals === 6));

  assert.deepEqual((await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows[0], t);
  await make(); // Trigger permissions/search_path retain ordinary publishing.
  const v1 = crypto.randomUUID(),
    v2 = crypto.randomUUID(),
    path = `${a}/${v1}/${crypto.randomUUID()}.png`;
  await as(a, () =>
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('research-premium-images',$1,$2,$3)",
      [path, a, { size: 100, mimetype: "image/png" }],
    ),
  );
  const create = (user, id, images = []) =>
    as(user, () =>
      db.query(
        "SELECT create_research_version($1,$2,'Public edition notes',repeat('secret',20),$3)",
        [id, t.id, images],
      ),
    );
  await assert.rejects(create(b, v1), /your published/);
  await create(a, v1, [path]);
  await create(a, v1, [path]);
  await assert.rejects(create(a, v1), /already used/);
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM read_research_version($1)", [v1])),
    /permission denied/,
  );
  await assert.rejects(
    as(b, () => db.query("SELECT * FROM read_research_version($1)", [v1])),
    /do not have access/,
  );
  await assert.rejects(
    as(b, () => db.query("SELECT * FROM thesis_commerce.version_content")),
    /permission denied/,
  );
  await assert.rejects(
    as(b, () =>
      db.query(
        "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','forged')",
        [b, v1],
      ),
    ),
    /permission denied/,
  );
  assert.equal((await as(null, () => db.query("SELECT * FROM research_versions"))).rows.length, 1);
  assert.equal(
    (
      await as(null, () =>
        db.query("SELECT * FROM storage.objects WHERE bucket_id='research-premium-images'"),
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await as(b, () =>
        db.query("SELECT * FROM storage.objects WHERE bucket_id='research-premium-images'"),
      )
    ).rows.length,
    0,
  );
  const offer = crypto.randomUUID(),
    offerArgs = [offer, v1, "Public offer description", "solana-usdc", "1500000"];
  const offerCall = (user, args) =>
    as(user, () => db.query("SELECT create_research_offer($1,$2,$3,$4,$5)", args));
  await offerCall(a, offerArgs);
  await offerCall(a, offerArgs);
  await assert.rejects(offerCall(b, [crypto.randomUUID(), ...offerArgs.slice(1)]), /own edition/);
  for (const amount of ["1.5", "-1", "0", "1e6"])
    await assert.rejects(
      offerCall(a, [crypto.randomUUID(), v1, "Description", "solana-usdc", amount]),
      /integer atomic/,
    );
  await assert.rejects(
    offerCall(a, [crypto.randomUUID(), v1, "Description", "fake-usdc", "10"]),
    /not approved/,
  );
  const access = () => as(b, () => db.query("SELECT * FROM read_research_version($1)", [v1]));
  await assert.rejects(access(), /do not have access/);
  await as(
    null,
    () =>
      db.query(
        "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','isolated-test-grant')",
        [b, v1],
      ),
    "service_role",
  );
  assert.equal((await access()).rows[0].content, "secret".repeat(20));
  assert.equal(
    (
      await as(b, () =>
        db.query("SELECT * FROM storage.objects WHERE bucket_id='research-premium-images'"),
      )
    ).rows.length,
    1,
  );
  await create(a, v2);
  await assert.rejects(
    as(b, () => db.query("SELECT * FROM read_research_version($1)", [v2])),
    /do not have access/,
  );
  await assert.rejects(
    as(b, () => db.query("SELECT grant_research_update($1,$2)", [v2, v1])),
    /own research/,
  );
  await as(a, () => db.query("SELECT grant_research_update($1,$2)", [v2, v1]));
  assert.equal(
    (await as(a, () => db.query("SELECT grant_research_update($1,$2) AS n", [v2, v1]))).rows[0].n,
    0,
  );
  assert.equal(
    (await as(b, () => db.query("SELECT * FROM read_research_version($1)", [v2]))).rows.length,
    1,
  );
  await assert.rejects(
    as(c, () => db.query("SELECT * FROM read_research_version($1)", [v2])),
    /do not have access/,
  );
  assert.equal((await as(c, () => db.query("SELECT * FROM research_entitlements"))).rows.length, 0);
  assert.equal((await as(b, () => db.query("SELECT * FROM research_entitlements"))).rows.length, 2);
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.version_content SET content=repeat('changed',20) WHERE version_id=$1",
      [v1],
    ),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM research_entitlements WHERE buyer_id=$1", [b]),
    /immutable/,
  );
  assert.equal(
    (
      await as(a, () =>
        db.query(
          "DELETE FROM storage.objects WHERE bucket_id='research-premium-images' RETURNING *",
        ),
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await as(a, () =>
        db.query(
          "UPDATE storage.objects SET name='replaced' WHERE bucket_id='research-premium-images' RETURNING *",
        ),
      )
    ).rows.length,
    0,
  );
  await assert.rejects(
    as(b, () =>
      db.query(
        "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('research-premium-images',$1,$2)",
        [path, a],
      ),
    ),
    /row-level security/,
  );
  assert.deepEqual((await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows[0], t);
  // Invalid content cannot leave an orphan edition after a partial write.
  const bad = crypto.randomUUID();
  await assert.rejects(
    as(a, () =>
      db.query("SELECT create_research_version($1,$2,'Notes','short','{}')", [bad, t.id]),
    ),
    /check constraint/,
  );
  assert.equal(
    (await db.query("SELECT * FROM research_versions WHERE id=$1", [bad])).rows.length,
    0,
  );
  await assert.rejects(
    create(a, crypto.randomUUID(), Array(11).fill(path)),
    /Invalid analysis images/,
  );
  await assert.rejects(
    create(a, crypto.randomUUID(), [`${b}/${v1}/${crypto.randomUUID()}.png`]),
    /own edition images/,
  );
  await assert.rejects(
    offerCall(a, [crypto.randomUUID(), v1, "Description", "solana-usdc", "9007199254740992"]),
    /exceeds supported/,
  );
  const parent = (
    await db.query("SELECT id FROM research_entitlements WHERE buyer_id=$1 AND version_id=$2", [
      b,
      v1,
    ])
  ).rows[0].id;
  await assert.rejects(
    db.query(
      "INSERT INTO research_entitlements(buyer_id,version_id,source,source_entitlement_id) VALUES($1,$2,'creator_update',$3)",
      [c, v2, parent],
    ),
    /same buyer/,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO research_entitlements(buyer_id,version_id,source) VALUES($1,$2,'backend')",
      [c, v1],
    ),
    /check constraint/,
  );
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.approved_assets SET token_address='impostor' WHERE id='base-usdc'",
    ),
    /identity is immutable/,
  );
  await assert.rejects(
    db.query("UPDATE research_offers SET amount_atomic=1 WHERE id=$1", [offer]),
    /immutable/,
  );
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM research_entitlements")),
    /permission denied/,
  );
  assert.equal(
    (await as(null, () => db.query("SELECT * FROM thesis_vote_counts($1)", [t.id]))).rows.length,
    1,
  );
  await as(b, () =>
    db.query(
      "INSERT INTO thesis_comments(thesis_id,author_id,body) VALUES($1,$2,'A valid comment')",
      [t.id, b],
    ),
  );
  await assert.rejects(
    as(a, () => db.query("SELECT set_thesis_author()")),
    /permission denied/,
  );
  // The featured read policy must reference the outer owner, not theses.user_id.
  assert.match(
    (
      await db.query(
        "SELECT qual FROM pg_policies WHERE tablename='profile_featured_theses' AND policyname='featured_public'",
      )
    ).rows[0].qual,
    /t.author_id = profile_featured_theses.user_id/,
  );
  // Subscription/access foundation is tested against populated legacy editions.
  const originalThesis = (await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows;
  const originalEntitlements = (await db.query("SELECT * FROM research_entitlements ORDER BY id"))
    .rows;
  const subscriptionMigration = files.find((x) =>
    x.endsWith("_inner_thesians_access_foundation.sql"),
  );
  // Apply intervening deployed commerce/wallet/tip migrations in their real order.
  await db.exec(
    "CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),not_after timestamptz); CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;",
  );
  for (const name of files.filter(
    (x) =>
      x.endsWith(".sql") &&
      x > files.find((n) => n.endsWith("_monetization_foundation.sql")) &&
      x < subscriptionMigration,
  ))
    await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
  await db.exec(await readFile("supabase/migrations/" + subscriptionMigration, "utf8"));
  assert.deepEqual(
    (await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows,
    originalThesis,
  );
  assert.deepEqual(
    (await db.query("SELECT * FROM research_entitlements ORDER BY id")).rows,
    originalEntitlements,
  );
  const plan = crypto.randomUUID(),
    membership = crypto.randomUUID();
  await as(a, () => db.query("SELECT set_creator_subscription_price($1,'1000000')", [plan]));
  await as(a, () => db.query("SELECT set_creator_subscription_price($1,'1000000')", [plan]));
  await assert.rejects(
    as(b, () => db.query("SELECT set_creator_subscription_price($1,'1000000')", [plan])),
    /already used/,
  );
  await assert.rejects(
    as(a, () => db.query("SELECT set_creator_subscription_price($1,'1.5')", [crypto.randomUUID()])),
    /integer/,
  );
  await assert.rejects(
    as(a, () =>
      db.query("SELECT set_creator_subscription_price($1,'1000001')", [crypto.randomUUID()]),
    ),
    /check constraint/,
  );
  await assert.rejects(
    as(b, () => db.query("SELECT * FROM thesis_commerce.creator_subscriptions")),
    /permission denied/,
  );
  const insertMembership = (role) =>
    as(
      null,
      () =>
        db.query(
          "INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES($1,$2,$3,$4)",
          [membership, a, c, plan],
        ),
      role,
    );
  await assert.rejects(insertMembership("authenticated"), /permission denied/);
  await insertMembership("service_role");
  const publicCount = async () =>
    (await as(null, () => db.query("SELECT inner_thesians_count($1)::int AS n", [a]))).rows[0].n;
  assert.equal(await publicCount(), 0);
  const premium = crypto.randomUUID(),
    superVersion = crypto.randomUUID(),
    free = crypto.randomUUID();
  const classified = (id, mode, images = []) =>
    as(a, () =>
      db.query(
        "SELECT create_classified_research_version($1,$2,'Access notes',repeat('classified',20),$3,$4)",
        [id, t.id, images, mode],
      ),
    );
  await classified(premium, "premium");
  await classified(superVersion, "super");
  await classified(free, "free");
  await classified(superVersion, "super");
  await assert.rejects(classified(superVersion, "free"), /immutable/);
  const readVersion = (user, id) =>
    as(user, () => db.query("SELECT * FROM read_research_version($1)", [id]));
  assert.equal((await readVersion(null, free)).rows[0].content, "classified".repeat(20));
  await assert.rejects(readVersion(null, premium), /do not have access/);
  await assert.rejects(readVersion(c, superVersion), /do not have access/);
  await as(
    null,
    () =>
      db.query("UPDATE thesis_commerce.creator_subscriptions SET status='active' WHERE id=$1", [
        membership,
      ]),
    "service_role",
  );
  assert.equal(await publicCount(), 0); // A status alone is not a paid period.
  await assert.rejects(readVersion(c, premium), /do not have access/);
  await as(
    null,
    () =>
      db.query(
        "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now()-interval '1 day',(now()-interval '1 day')+interval '1 month','isolated-subscription-test')",
        [crypto.randomUUID(), membership],
      ),
    "service_role",
  );
  assert.equal(await publicCount(), 1);
  assert.equal((await readVersion(c, premium)).rows.length, 1);
  assert.equal((await readVersion(c, superVersion)).rows.length, 1);
  assert.equal((await readVersion(c, v1)).rows.length, 1); // Subscribers can read legacy editions too.
  assert.equal(
    (await as(c, () => db.query("SELECT * FROM inner_thesians_list($1)", [a]))).rows[0].id,
    c,
  );
  await assert.rejects(
    as(b, () => db.query("SELECT * FROM inner_thesians_list($1)", [a])),
    /Only active/,
  );
  await assert.rejects(
    as(a, () => db.query("SELECT * FROM inner_thesians_list($1)", [a])),
    /Only active/,
  );
  await assert.rejects(
    as(null, () => db.query("SELECT * FROM inner_thesians_list($1)", [a])),
    /permission denied/,
  );
  await assert.rejects(
    as(
      null,
      () =>
        db.query(
          "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now(),now()+interval '1 month','overlap-test')",
          [crypto.randomUUID(), membership],
        ),
      "service_role",
    ),
    /cannot overlap/,
  );
  await assert.rejects(
    offerCall(a, [crypto.randomUUID(), superVersion, "Super offer", "solana-usdc", "1000000"]),
    /Only Premium/,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','not-super-purchase')",
      [b, superVersion],
    ),
    /Only Premium/,
  );
  await db.query(
    "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','isolated-premium-purchase')",
    [c, premium],
  );
  await assert.rejects(
    as(b, () => db.query("SELECT cancel_creator_subscription($1)", [membership])),
    /does not belong/,
  );
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [membership]));
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [membership]));
  assert.equal(await publicCount(), 0);
  await assert.rejects(readVersion(c, superVersion), /do not have access/);
  await assert.rejects(readVersion(c, v1), /do not have access/);
  assert.equal((await readVersion(c, premium)).rows.length, 1); // Purchased version survives cancellation.
  await assert.rejects(
    as(c, () => db.query("SELECT * FROM inner_thesians_list($1)", [a])),
    /Only active/,
  );
  await assert.rejects(
    as(
      null,
      () =>
        db.query(
          "UPDATE thesis_commerce.creator_subscriptions SET status='active',cancelled_at=NULL WHERE id=$1",
          [membership],
        ),
      "service_role",
    ),
    /cannot be reactivated/,
  );
  await assert.rejects(
    as(
      null,
      () =>
        db.query(
          "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now()+interval '2 months',now()+interval '3 months','cancelled-test')",
          [crypto.randomUUID(), membership],
        ),
      "service_role",
    ),
    /cancelled/,
  );
  // Expiry revokes access without waiting for a scheduled job.
  const expired = crypto.randomUUID();
  await as(
    null,
    () =>
      db.query(
        "INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES($1,$2,$3,$4)",
        [expired, a, c, plan],
      ),
    "service_role",
  );
  await as(
    null,
    () =>
      db.query("UPDATE thesis_commerce.creator_subscriptions SET status='active' WHERE id=$1", [
        expired,
      ]),
    "service_role",
  );
  await as(
    null,
    () =>
      db.query(
        "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now()-interval '3 months',(now()-interval '3 months')+interval '1 month','expired-test')",
        [crypto.randomUUID(), expired],
      ),
    "service_role",
  );
  assert.equal(await publicCount(), 0);
  await assert.rejects(readVersion(c, superVersion), /do not have access/);
  assert.deepEqual(
    (await db.query("SELECT * FROM theses WHERE id=$1", [t.id])).rows,
    originalThesis,
  );
  const freeImageVersion = crypto.randomUUID();
  const freeImagePath = `${a}/${freeImageVersion}/${crypto.randomUUID()}.png`;
  await as(a, () =>
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('research-premium-images',$1,$2,$3)",
      [freeImagePath, a, { size: 100, mimetype: "image/png" }],
    ),
  );
  await classified(freeImageVersion, "free", [freeImagePath]);
  assert.equal(
    (
      await as(null, () =>
        db.query("SELECT name FROM storage.objects WHERE name=$1", [freeImagePath]),
      )
    ).rows.length,
    1,
  );
  assert.equal(
    (await as(null, () => db.query("SELECT name FROM storage.objects WHERE name=$1", [path]))).rows
      .length,
    0,
  );
  await as(a, () =>
    db.query("SELECT set_creator_subscription_price($1,'2000000')", [crypto.randomUUID()]),
  );
  assert.equal(
    (
      await db.query(
        "SELECT amount_atomic::text AS amount FROM creator_subscription_plans WHERE id=$1",
        [plan],
      )
    ).rows[0].amount,
    "1000000",
  );
  await assert.rejects(
    db.query("UPDATE creator_subscription_plans SET amount_atomic=3000000 WHERE id=$1", [plan]),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.subscription_periods WHERE subscription_id=$1", [
      membership,
    ]),
    /immutable/,
  );
  await assert.rejects(
    as(b, () =>
      db.query("INSERT INTO research_access_types(version_id,access_type) VALUES($1,'free')", [v1]),
    ),
    /permission denied/,
  );
  const checks = (await db.query(await readFile("supabase/verify_inner_thesians.sql", "utf8")))
    .rows[0];
  for (const [key, value] of Object.entries(checks)) assert.equal(value, true, key);
  const paidMigration = files.find((x) => x.endsWith("_protected_thesis_publishing.sql"));
  // Storage is shared: prove the paid-image change does not broaden another bucket.
  // A coincident path must not grant research readers access to unrelated objects.
  const unrelatedPath = `${a}/${crypto.randomUUID()}/${crypto.randomUUID()}.png`;
  await db.exec(
    "INSERT INTO storage.buckets(id,name,public) VALUES('unrelated-private','unrelated-private',false); CREATE POLICY unrelated_private_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING(bucket_id<>'unrelated-private' OR owner_id=auth.uid()::text);",
  );
  await db.query(
    "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('unrelated-private',$1,$2,$3)",
    [unrelatedPath, a, { size: 100, mimetype: "image/png" }],
  );
  // Role changes are transaction-scoped, so evaluate independently in sequence.
  const unrelatedBefore = [];
  for (const user of [null, a, b])
    unrelatedBefore.push(
      (
        await as(user, () =>
          db.query("SELECT name FROM storage.objects WHERE bucket_id='unrelated-private'"),
        )
      ).rows,
    );
  assert.deepEqual(unrelatedBefore, [[], [{ name: unrelatedPath }], []]);
  await db.exec(await readFile("supabase/migrations/" + paidMigration, "utf8"));
  const unrelatedAfter = [];
  for (const user of [null, a, b])
    unrelatedAfter.push(
      (
        await as(user, () =>
          db.query("SELECT name FROM storage.objects WHERE bucket_id='unrelated-private'"),
        )
      ).rows,
    );
  assert.deepEqual(
    unrelatedAfter,
    unrelatedBefore,
    "Paid image policies must preserve unrelated bucket access",
  );
  const paidId = crypto.randomUUID(),
    paidImage = `${a}/${paidId}/${crypto.randomUUID()}.png`;
  await as(a, () =>
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('thesis-images',$1,$2,$3)",
      [paidImage, a, { size: 100, mimetype: "image/png" }],
    ),
  );
  const paidData = {
    access_type: "premium",
    public_preview:
      "A public introduction that explains the subject without revealing the research.",
    unlock_price_atomic: "2000000",
    asset: "Solana",
    ticker: "SOL",
    position: "Bullish",
    headline: "Protected analysis of Solana markets",
    conviction: 7,
    horizon: "3 months",
    reasoning: "SECRET-REASONING ".repeat(10),
    invalidation: "SECRET-INVALIDATION criteria",
    target: "SECRET-TARGET",
    evidence: ["https://example.com/secret-evidence"],
    image_paths: [paidImage],
  };
  const publishPaid = (user, id, body) =>
    as(user, () => db.query("SELECT * FROM publish_protected_thesis($1,$2)", [id, body]));
  await publishPaid(a, paidId, paidData);
  await publishPaid(a, paidId, paidData);
  await assert.rejects(publishPaid(b, paidId, paidData), /different content/);
  await assert.rejects(
    publishPaid(a, paidId, { ...paidData, reasoning: "changed ".repeat(10) }),
    /different content/,
  );
  const anonPaid = (await as(null, () => db.query("SELECT * FROM theses WHERE id=$1", [paidId])))
    .rows[0];
  assert.equal(anonPaid.reasoning, paidData.public_preview);
  assert.equal(anonPaid.target, null);
  assert.equal(anonPaid.target_price, null);
  assert.deepEqual(anonPaid.evidence, []);
  assert.deepEqual(anonPaid.image_paths, []);
  assert.ok(!JSON.stringify(anonPaid).includes("SECRET"));
  const readPaid = (user, id = paidId) =>
    as(user, () => db.query("SELECT read_protected_thesis($1) AS body", [id]));
  assert.equal((await readPaid(b)).rows[0].body, null);
  await assert.rejects(readPaid(null), /permission denied/);
  assert.equal((await readPaid(a)).rows[0].body.body.reasoning, paidData.reasoning.trim());
  assert.equal(
    (await as(null, () => db.query("SELECT name FROM storage.objects WHERE name=$1", [paidImage])))
      .rows.length,
    0,
  );
  assert.equal(
    (await as(b, () => db.query("SELECT name FROM storage.objects WHERE name=$1", [paidImage])))
      .rows.length,
    0,
  );
  await as(a, () =>
    db.query("INSERT INTO thesis_updates(thesis_id,author_id,body) VALUES($1,$2,'SECRET-UPDATE')", [
      paidId,
      a,
    ]),
  );
  await as(a, () =>
    db.query(
      "INSERT INTO thesis_comments(thesis_id,author_id,body) VALUES($1,$2,'SECRET-COMMENT')",
      [paidId, a],
    ),
  );
  for (const table of ["thesis_updates", "thesis_comments"])
    assert.equal(
      (await as(null, () => db.query(`SELECT * FROM ${table} WHERE thesis_id=$1`, [paidId]))).rows
        .length,
      0,
    );
  await assert.rejects(
    as(b, () =>
      db.query(
        "INSERT INTO thesis_comments(thesis_id,author_id,body) VALUES($1,$2,'Cannot comment on locked research')",
        [paidId, b],
      ),
    ),
    /row-level security/,
  );
  await db.query(
    "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','isolated-paid-original')",
    [b, paidId],
  );
  assert.equal((await readPaid(b)).rows[0].body.comments[0].text, "SECRET-COMMENT");
  assert.equal((await readPaid(b)).rows[0].body.updates[0].text, "SECRET-UPDATE");
  assert.equal(
    (await as(b, () => db.query("SELECT name FROM storage.objects WHERE name=$1", [paidImage])))
      .rows.length,
    1,
  );
  await db.query(
    "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('unrelated-private',$1,$2,$3)",
    [paidImage, a, { size: 100, mimetype: "image/png" }],
  );
  assert.equal(
    (
      await as(b, () =>
        db.query(
          "SELECT name FROM storage.objects WHERE bucket_id='unrelated-private' AND name=$1",
          [paidImage],
        ),
      )
    ).rows.length,
    0,
    "A purchased research path cannot open an unrelated bucket",
  );
  const superId = crypto.randomUUID();
  const superData = { ...paidData, access_type: "super", image_paths: [] };
  delete superData.unlock_price_atomic;
  await publishPaid(a, superId, superData);
  assert.equal(
    (
      await db.query("SELECT count(*)::int AS n FROM research_offers WHERE version_id=$1", [
        superId,
      ])
    ).rows[0].n,
    0,
  );
  assert.equal((await readPaid(b, superId)).rows[0].body, null);
  await assert.rejects(
    offerCall(a, [crypto.randomUUID(), paidId, "Different offer", "solana-usdc", "1000000"]),
    /immutable published price/,
  );
  await as(
    null,
    () =>
      db.query(
        "INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES($1,$2,now(),now()+interval '1 month','isolated-original-member')",
        [crypto.randomUUID(), expired],
      ),
    "service_role",
  );
  assert.equal((await readPaid(c, superId)).rows[0].body.body.reasoning, paidData.reasoning.trim());
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [expired]));
  assert.equal((await readPaid(c, superId)).rows[0].body, null);
  assert.equal((await readPaid(c)).rows[0].body, null);
  const superLater = crypto.randomUUID();
  await as(a, () =>
    db.query(
      "SELECT create_research_version($1,$2,'Later Super notes',repeat('super private',20),'{}')",
      [superLater, superId],
    ),
  );
  await assert.rejects(
    offerCall(a, [crypto.randomUUID(), superLater, "Later offer", "solana-usdc", "1000000"]),
    /Only Premium/,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO research_entitlements(buyer_id,version_id,source,backend_reference) VALUES($1,$2,'backend','isolated-invalid-super-edition')",
      [b, superLater],
    ),
    /Only Premium/,
  );
  await assert.rejects(readVersion(b, superLater), /do not have access/);
  const broken = crypto.randomUUID();
  await assert.rejects(
    publishPaid(a, broken, { ...paidData, unlock_price_atomic: "2000001", image_paths: [] }),
    /Invalid USDC/,
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM theses WHERE id=$1", [broken])).rows[0].n,
    0,
  );
  await assert.rejects(
    publishPaid(a, broken, { ...paidData, image_paths: [paidImage] }),
    /own publication/,
  );
  await assert.rejects(
    publishPaid(a, broken, { ...paidData, settlement_rule: "reach_close", image_paths: [] }),
    /Free Thesis/,
  );
  await assert.rejects(
    db.query(
      "UPDATE theses SET access_type='free',protected_version_id=NULL,unlock_price_atomic=NULL WHERE id=$1",
      [paidId],
    ),
    /immutable/,
  );
  const forged = crypto.randomUUID();
  await assert.rejects(
    as(a, () =>
      db.query(
        "INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,access_type,protected_version_id) VALUES($1,$2,'Solana','SOL','Bullish','Forged protected original',repeat('p',50),7,'1 month','Full invalidation criteria are available with this research.','super',$1)",
        [forged, a],
      ),
    ),
    /Private original|foreign key/,
  );
  const paidChecks = (
    await db.query(await readFile("supabase/verify_protected_publishing.sql", "utf8"))
  ).rows[0];
  for (const [key, value] of Object.entries(paidChecks)) assert.equal(value, true, key);
  // Direct checkout reuses entitlements and monthly periods, never legacy escrow accounting.
  const checkoutMigration = files.find((x) => x.endsWith("_direct_research_checkout.sql"));
  for (const value of Object.values(
    (await db.query(await readFile("supabase/check_direct_research_checkout.sql", "utf8"))).rows[0],
  ))
    assert.equal(value, true);
  await db.exec(await readFile("supabase/migrations/" + checkoutMigration, "utf8"));
  for (const value of Object.values(
    (await db.query(await readFile("supabase/verify_direct_research_checkout.sql", "utf8")))
      .rows[0],
  ))
    assert.equal(value, true);
  const sidB = crypto.randomUUID(),
    sidC = crypto.randomUUID();
  await db.query("INSERT INTO auth.sessions(id,user_id) VALUES($1,$2),($3,$4)", [sidB, b, sidC, c]);
  const wallets = { [a]: "A".repeat(32), [b]: "B".repeat(32), [c]: "C".repeat(32) };
  for (const user of [a, b, c])
    await db.query(
      "INSERT INTO user_embedded_wallets(user_id,privy_user_id,chain_type,address,supported_networks) VALUES($1,$2,'solana',$3,ARRAY['solana'])",
      [user, "privy-" + user, wallets[user]],
    );
  const digest = "a".repeat(64),
    treasury = "D".repeat(32);
  function directQuote(id, kind, target, buyer, amount = "2000000") {
    return {
      id,
      kind,
      targetId: target,
      creatorId: a,
      creatorHandle: "alice",
      creatorAddress: wallets[a],
      treasuryAddress: treasury,
      gross: amount,
      creator: String((BigInt(amount) * 9n) / 10n),
      platform: String(BigInt(amount) / 10n),
      transfer: {
        address: wallets[buyer],
        network: "solana",
        atomic: amount,
        expires: Date.now() + 60000,
      },
    };
  }
  const prepareDirect = (buyer, session, id, kind, target, quote, role = "service_role") =>
    as(
      null,
      () =>
        db.query("SELECT prepare_direct_research_payment($1,$2,$3,$4,$5,$6,$7) AS q", [
          id,
          buyer,
          session,
          kind,
          target,
          quote,
          digest,
        ]),
      role,
    );
  const settleDirect = (
    buyer,
    session,
    id,
    sig,
    status = "confirmed",
    hash = digest,
    role = "service_role",
  ) =>
    as(
      null,
      () =>
        db.query("SELECT settle_direct_research_payment($1,$2,$3,$4,$5,$6,123) AS receipt", [
          id,
          buyer,
          session,
          sig,
          hash,
          status,
        ]),
      role,
    );
  const purchase = crypto.randomUUID(),
    q = directQuote(purchase, "premium", paidId, c);
  await assert.rejects(
    prepareDirect(c, sidC, purchase, "premium", paidId, q, "authenticated"),
    /permission denied/,
  );
  await assert.rejects(
    prepareDirect(c, sidC, purchase, "premium", paidId, { ...q, gross: "100000" }),
    /terms changed/,
  );
  await prepareDirect(c, sidC, purchase, "premium", paidId, q);
  await prepareDirect(c, sidC, purchase, "premium", paidId, q); // idempotent quote
  assert.equal((await readPaid(c)).rows[0].body, null);
  await assert.rejects(
    prepareDirect(c, sidC, crypto.randomUUID(), "premium", paidId, {
      ...q,
      id: crypto.randomUUID(),
    }),
    /awaiting/,
  );
  await assert.rejects(
    settleDirect(c, sidC, purchase, "E".repeat(88), "confirmed", digest, "authenticated"),
    /permission denied/,
  );
  await assert.rejects(
    settleDirect(c, sidC, purchase, "E".repeat(88), "confirmed", "b".repeat(64)),
    /proof differs/,
  );
  await settleDirect(c, sidC, purchase, "E".repeat(88));
  await settleDirect(c, sidC, purchase, "E".repeat(88));
  assert.ok((await readPaid(c)).rows[0].body);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM research_entitlements WHERE buyer_id=$1 AND version_id=$2",
        [c, paidId],
      )
    ).rows[0].n,
    1,
  );
  await assert.rejects(settleDirect(c, sidC, purchase, "F".repeat(88)), /Different proof/);
  assert.equal(
    (await as(b, () => db.query("SELECT id FROM research_payments WHERE id=$1", [purchase]))).rows
      .length,
    0,
  );
  assert.equal(
    (await as(c, () => db.query("SELECT id FROM research_payments WHERE id=$1", [purchase]))).rows
      .length,
    1,
  );
  await assert.rejects(
    as(c, () =>
      db.query("UPDATE research_payments SET status='confirmed' WHERE id=$1", [purchase]),
    ),
    /permission denied/,
  );
  // A new current plan; stale frontend prices cannot be charged.
  const newPlan = crypto.randomUUID();
  await as(a, () => db.query("SELECT set_creator_subscription_price($1,'3000000')", [newPlan]));
  const subPay = crypto.randomUUID(),
    subQuote = directQuote(subPay, "subscription", newPlan, c, "3000000");
  await assert.rejects(
    prepareDirect(
      c,
      sidC,
      crypto.randomUUID(),
      "subscription",
      plan,
      directQuote(crypto.randomUUID(), "subscription", plan, c, "1000000"),
    ),
    /price changed/,
  );
  await prepareDirect(c, sidC, subPay, "subscription", newPlan, subQuote);
  const ownMembership = () => as(c, () => db.query("SELECT my_creator_membership($1) AS m", [a]));
  assert.equal((await ownMembership()).rows[0].m.active, false);
  await settleDirect(c, sidC, subPay, "G".repeat(88));
  assert.equal((await ownMembership()).rows[0].m.active, true);
  assert.ok((await readVersion(c, superId)).rows.length);
  // Renewal foundation preserves existing access and cannot execute charges.
  const renewalMigration = files.find((x) => x.endsWith("_subscription_renewal_foundation.sql"));
  await db.exec(await readFile("supabase/migrations/" + renewalMigration, "utf8"));
  const renewal = crypto.randomUUID();
  const ownRenewal = () =>
    as(c, () => db.query("SELECT my_subscription_renewal_status($1) AS r", [subPay]));
  assert.deepEqual((await ownRenewal()).rows[0].r, { enabled: false, status: "disabled" });
  for (const user of [null, a, b]) {
    await assert.rejects(
      as(user, () => db.query("SELECT my_subscription_renewal_status($1)", [subPay])),
      /permission denied|does not belong/,
    );
  }
  const insertAgreement = (amount = "3000000", status = "disabled") =>
    db.query(
      "INSERT INTO thesis_commerce.subscription_renewal_agreements(id,subscription_id,plan_id,amount_atomic,status) VALUES($1,$2,$3,$4,$5)",
      [renewal, subPay, newPlan, amount, status],
    );
  await assert.rejects(insertAgreement("1000000"), /terms must match/);
  await assert.rejects(
    insertAgreement("3000000", "authorized"),
    /starts disabled|check constraint/,
  );
  await insertAgreement();
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.subscription_renewal_agreements SET amount_atomic=4000000 WHERE id=$1",
      [renewal],
    ),
    /terms must match/,
  );
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.subscription_renewal_agreements SET provider_signer_id='signer' WHERE id=$1",
      [renewal],
    ),
    /immutable/,
  );
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(
      as(c, () => db.query("SELECT * FROM thesis_commerce.subscription_renewal_agreements"), role),
      /permission denied/,
    );
    await assert.rejects(
      as(c, () => db.query("DELETE FROM thesis_commerce.subscription_renewal_attempts"), role),
      /permission denied/,
    );
  }
  await assert.rejects(
    db.query(
      "INSERT INTO thesis_commerce.subscription_renewal_attempts(id,agreement_id,period_start,period_end) VALUES($1,$2,now(),now()+interval '1 month')",
      [crypto.randomUUID(), renewal],
    ),
    /not enabled/,
  );
  // Simulated existing attempts ONLY inside this disposable test database.
  await db.exec(
    "ALTER TABLE thesis_commerce.subscription_renewal_attempts DISABLE TRIGGER renewal_attempt_guard",
  );
  const reserved = crypto.randomUUID(),
    submitted = crypto.randomUUID(),
    uncertain = crypto.randomUUID();
  for (const [id, status, offset, signature] of [
    [reserved, "reserved", 1, null],
    [submitted, "submitted", 2, "K".repeat(88)],
    [uncertain, "uncertain", 3, null],
  ]) {
    await db.query(
      "INSERT INTO thesis_commerce.subscription_renewal_attempts(id,agreement_id,period_start,period_end,status,signature) VALUES($1,$2,date_trunc('month',now())+($3 * interval '1 month'),date_trunc('month',now())+(($3+1)*interval '1 month'),$4,$5)",
      [id, renewal, offset, status, signature],
    );
  }
  await db.exec(
    "ALTER TABLE thesis_commerce.subscription_renewal_attempts ENABLE TRIGGER renewal_attempt_guard",
  );
  await assert.rejects(
    db.query(
      "INSERT INTO thesis_commerce.subscription_renewal_agreements(id,subscription_id,plan_id,amount_atomic) VALUES($1,$2,$3,3000000)",
      [crypto.randomUUID(), subPay, newPlan],
    ),
    /unique/,
  );
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [subPay]));
  assert.deepEqual((await ownRenewal()).rows[0].r, { enabled: false, status: "revoked" });
  for (const [id, status] of [
    [reserved, "cancelled"],
    [submitted, "submitted"],
    [uncertain, "uncertain"],
  ]) {
    assert.equal(
      (
        await db.query(
          "SELECT status FROM thesis_commerce.subscription_renewal_attempts WHERE id=$1",
          [id],
        )
      ).rows[0].status,
      status,
    );
  }
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [subPay])); // idempotent
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.subscription_renewal_agreements SET status='disabled' WHERE id=$1",
      [renewal],
    ),
    /Revoked/,
  );
  await assert.rejects(
    db.query(
      "UPDATE thesis_commerce.subscription_renewal_attempts SET status='cancelled' WHERE id=$1",
      [submitted],
    ),
    /require reconciliation/,
  );
  await assert.rejects(
    db.query("UPDATE thesis_commerce.subscription_renewal_attempts SET signature=$2 WHERE id=$1", [
      submitted,
      "L".repeat(88),
    ]),
    /immutable/,
  );
  await assert.rejects(
    db.query("DELETE FROM thesis_commerce.subscription_renewal_attempts WHERE id=$1", [reserved]),
    /retained/,
  );
  const renewalChecks = (
    await db.query(await readFile("supabase/verify_subscription_renewal.sql", "utf8"))
  ).rows[0];
  for (const [key, value] of Object.entries(renewalChecks)) assert.equal(value, true, key);
  console.log(
    "Renewal foundation: caller isolation, pinned terms, disabled execution, immutable history and cancellation preserving submitted/uncertain attempts passed.",
  );

  assert.equal((await ownMembership()).rows[0].m.active, false);
  await assert.rejects(readVersion(c, superId), /do not have access/);
  assert.ok((await readPaid(c)).rows[0].body); // lifetime access survives cancellation
  // Late proof after pending cancellation is still recorded, never reactivates access.
  const cancelledPay = crypto.randomUUID();
  await prepareDirect(
    c,
    sidC,
    cancelledPay,
    "subscription",
    newPlan,
    directQuote(cancelledPay, "subscription", newPlan, c, "3000000"),
  );
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)", [cancelledPay]));
  await settleDirect(c, sidC, cancelledPay, "H".repeat(88));
  assert.equal((await ownMembership()).rows[0].m.active, false);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM thesis_commerce.subscription_periods WHERE subscription_id=$1",
        [cancelledPay],
      )
    ).rows[0].n,
    0,
  );
  const failedPay = crypto.randomUUID();
  await prepareDirect(
    c,
    sidC,
    failedPay,
    "subscription",
    newPlan,
    directQuote(failedPay, "subscription", newPlan, c, "3000000"),
  );
  await settleDirect(c, sidC, failedPay, "J".repeat(88), "failed");
  assert.equal((await ownMembership()).rows[0].m.status, "cancelled");
  await assert.rejects(
    prepareDirect(
      c,
      sidC,
      crypto.randomUUID(),
      "premium",
      superId,
      directQuote(crypto.randomUUID(), "premium", superId, c),
    ),
    /Premium original/,
  );
  await as(a, () =>
    db.query("SELECT set_creator_subscription_price($1,'4000000')", [crypto.randomUUID()]),
  );
  assert.equal(
    (
      await db.query(
        "SELECT amount_atomic::text AS amount FROM thesis_commerce.subscription_renewal_agreements WHERE id=$1",
        [renewal],
      )
    ).rows[0].amount,
    "3000000",
  );
  // Consent migration reuses foundation records without rewriting historical rows.
  const consentMigration = files.find((x) => x.endsWith("_subscription_renewal_consent.sql"));
  for (const [key,value] of Object.entries((await db.query(await readFile("supabase/check_subscription_renewal_consent.sql","utf8"))).rows[0])) assert.equal(value,true,key);
  const historyBefore = (await db.query("SELECT to_jsonb(a) AS a FROM thesis_commerce.subscription_renewal_agreements a WHERE id=$1", [renewal])).rows[0].a;
  await db.exec(await readFile("supabase/migrations/" + consentMigration, "utf8"));
  const historyAfter = (await db.query("SELECT to_jsonb(a) AS a FROM thesis_commerce.subscription_renewal_agreements a WHERE id=$1", [renewal])).rows[0].a;
  for (const [key, value] of Object.entries(historyBefore)) assert.deepEqual(historyAfter[key], value, key);
  await db.query("UPDATE user_embedded_wallets SET wallet_id=$1 WHERE user_id=$2 AND chain_type='solana'", ["wallet-c", c]);
  const consentPay = crypto.randomUUID(), latestPlan = (await db.query("SELECT id FROM creator_subscription_plans WHERE creator_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1", [a])).rows[0].id;
  await prepareDirect(c, sidC, consentPay, "subscription", latestPlan, directQuote(consentPay, "subscription", latestPlan, c, "4000000"));
  await settleDirect(c, sidC, consentPay, "K".repeat(88));
  const consentToken = crypto.randomUUID();
  const reserveConsent = (buyer=c, session=sidC, sub=consentPay, token=consentToken, role="service_role") => as(null, () => db.query("SELECT prepare_subscription_renewal_consent($1,$2,$3,$4,$5,$6,$7) AS a", [buyer, session, sub, token, treasury, "billing", "policy-owner"]), role);
  for (const role of ["anon", "authenticated"]) await assert.rejects(reserveConsent(c,sidC,consentPay,consentToken,role), /permission denied/);
  await assert.rejects(reserveConsent(b,sidB), /does not belong/);
  await assert.rejects(reserveConsent(c,crypto.randomUUID()), /session ended|Active session/);
  await assert.rejects(reserveConsent(c,sidC,subPay), /Active paid|Stopped/);
  const consent = (await reserveConsent()).rows[0].a;
  assert.equal(consent.provisionNeeded, true);
  assert.equal(consent.amount_atomic, "4000000");
  assert.equal(consent.provider_wallet_id, "wallet-c");
  const retryConsent = (await reserveConsent(c,sidC,consentPay,crypto.randomUUID())).rows[0].a;
  assert.equal(retryConsent.provisionNeeded, false);
  assert.equal(retryConsent.provision_token, consentToken);
  const resource = (kind, id, token=consentToken) => as(null, () => db.query("SELECT record_subscription_renewal_resource($1,$2,$3,$4,$5,$6)",[c,sidC,consentPay,token,kind,id]), "service_role");
  const confirmConsent = () => as(null, () => db.query("SELECT confirm_subscription_renewal_consent($1,$2,$3)",[c,sidC,consentPay]), "service_role");
  await assert.rejects(confirmConsent(), /Restricted provider/);
  await assert.rejects(resource("signer","sub-signer"), /out of order/);
  await assert.rejects(resource("policy","sub-policy",crypto.randomUUID()), /Invalid provisioning/);
  await resource("policy","sub-policy");
  await assert.rejects(resource("policy","replacement-policy"), /already recorded/);
  await assert.rejects(resource("signer","billing"), /out of order/);
  await resource("signer","sub-signer");
  await confirmConsent();
  await confirmConsent(); // Idempotent verification; no second consent or charge.
  const authorized = (await as(c, () => db.query("SELECT my_subscription_renewal_status($1) AS s",[consentPay]))).rows[0].s;
  assert.equal(authorized.enabled,false);
  assert.equal(authorized.consentState,"authorized");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM thesis_commerce.subscription_periods WHERE subscription_id=$1",[consentPay])).rows[0].n,1);
  await assert.rejects(db.query("UPDATE thesis_commerce.subscription_renewal_agreements SET treasury_address=$1 WHERE subscription_id=$2",[wallets[b],consentPay]), /immutable/);
  await assert.rejects(db.query("INSERT INTO thesis_commerce.subscription_renewal_attempts(id,agreement_id,period_start,period_end) VALUES($1,$2,now(),now()+interval '1 month')",[crypto.randomUUID(),consent.id]), /not enabled/);
  await as(c, () => db.query("SELECT cancel_creator_subscription($1)",[consentPay]));
  assert.equal((await as(c, () => db.query("SELECT my_subscription_renewal_status($1) AS s",[consentPay]))).rows[0].s.status,"revocation_pending");
  await assert.rejects(confirmConsent(), /Restricted provider/);
  await assert.rejects(reserveConsent(), /Active paid/);
  await assert.rejects(as(null, () => db.query("SELECT mark_subscription_renewal_revoked($1,$2,$3,$4)",[c,sidC,consentPay,"another-signer"]),"service_role"), /Stopped signer/);
  await as(null, () => db.query("SELECT mark_subscription_renewal_revoked($1,$2,$3,$4)",[c,sidC,consentPay,"sub-signer"]),"service_role");
  await as(null, () => db.query("SELECT mark_subscription_renewal_revoked($1,$2,$3,$4)",[c,sidC,consentPay,"sub-signer"]),"service_role");
  assert.equal((await as(c, () => db.query("SELECT my_subscription_renewal_status($1) AS s",[consentPay]))).rows[0].s.status,"revoked");
  for (const [key,value] of Object.entries((await db.query(await readFile("supabase/verify_subscription_renewal_consent.sql","utf8"))).rows[0])) assert.equal(value,true,key);
  console.log("Renewal consent: existing history preserved, owner/session isolation, one provisioning reservation, pinned terms, ordered immutable provider metadata, no execution/access extension, immediate cancellation and idempotent revocation passed.");

  const workerMigration=files.find((x)=>x.endsWith("_subscription_renewal_worker.sql"));
  for(const [key,value] of Object.entries((await db.query(await readFile("supabase/check_subscription_renewal_worker.sql","utf8"))).rows[0])) assert.equal(value,true,key);
  await db.exec(await readFile("supabase/migrations/"+workerMigration,"utf8"));
  for(const [key,value] of Object.entries((await db.query(await readFile("supabase/verify_subscription_renewal_worker.sql","utf8"))).rows[0])) assert.equal(value,true,key);
  // Reset only fixture checkout-rate timestamps before creating another test subscription.
  await db.exec("ALTER TABLE public.research_payments DISABLE TRIGGER payment_immutable");
  await db.query("UPDATE public.research_payments SET created_at=now()-interval '2 hours' WHERE payer_id=$1",[c]);
  await db.exec("ALTER TABLE public.research_payments ENABLE TRIGGER payment_immutable");
  const workerSub=crypto.randomUUID(), workerConsentToken=crypto.randomUUID();
  await prepareDirect(c,sidC,workerSub,"subscription",latestPlan,directQuote(workerSub,"subscription",latestPlan,c,"4000000"));
  await settleDirect(c,sidC,workerSub,"L".repeat(88));
  await as(null,()=>db.query("SELECT prepare_subscription_renewal_consent($1,$2,$3,$4,$5,$6,$7)",[c,sidC,workerSub,workerConsentToken,treasury,"billing","policy-owner"]),"service_role");
  for(const [kind,id] of [["policy","worker-policy"],["signer","worker-signer"]]) await as(null,()=>db.query("SELECT record_subscription_renewal_resource($1,$2,$3,$4,$5,$6)",[c,sidC,workerSub,workerConsentToken,kind,id]),"service_role");
  await as(null,()=>db.query("SELECT confirm_subscription_renewal_consent($1,$2,$3)",[c,sidC,workerSub]),"service_role");
  const claimWorker=(token=crypto.randomUUID())=>as(null,()=>db.query("SELECT claim_subscription_renewal($1) AS w",[token]),"service_role");
  assert.equal((await claimWorker()).rows[0].w,null,"disabled database cannot claim");
  for(const role of ["anon","authenticated"]){
   await assert.rejects(as(c,()=>db.query("SELECT claim_subscription_renewal($1)",[crypto.randomUUID()]),role),/permission denied/);
   await assert.rejects(as(c,()=>db.query("SELECT subscription_renewal_work()"),role),/permission denied/);
  }
  await assert.rejects(as(null,()=>db.query("UPDATE thesis_commerce.renewal_worker_control SET enabled=true"),"service_role"),/permission denied/);
  await db.exec("UPDATE thesis_commerce.renewal_worker_control SET enabled=true");
  assert.equal((await claimWorker()).rows[0].w,null,"no early charge");
  // Advance the fixture's paid boundary, leaving production's immutable periods untouched.
  await db.exec("ALTER TABLE thesis_commerce.subscription_periods DISABLE TRIGGER subscription_periods_immutable");
  await db.query("UPDATE thesis_commerce.subscription_periods SET period_start=date_trunc('day',now())-interval '1 month',period_end=date_trunc('day',now()) WHERE subscription_id=$1",[workerSub]);
  await db.exec("ALTER TABLE thesis_commerce.subscription_periods ENABLE TRIGGER subscription_periods_immutable");
  const workerLease=crypto.randomUUID(), workerClaim=(await claimWorker(workerLease)).rows[0].w;
  assert(workerClaim); assert.equal(workerClaim.agreement.amount_atomic,"4000000");
  assert.equal((await claimWorker()).rows[0].w,null,"concurrent worker cannot claim leased period");
  const workerAttempt=workerClaim.attempt.id;
  const arm=(token=workerLease)=>as(null,()=>db.query("SELECT arm_subscription_renewal($1,$2,$3,$4,$5) AS ok",[workerAttempt,token,"AQ==","e".repeat(64),100]),"service_role");
  assert.equal((await arm(crypto.randomUUID())).rows[0].ok,false,"wrong lease cannot arm");
  assert.equal((await arm()).rows[0].ok,true);
  assert.equal((await arm()).rows[0].ok,false,"one submission boundary only");
  assert.equal((await claimWorker()).rows[0].w,null,"uncertain attempt blocks duplicate signing");
  await assert.rejects(db.query("UPDATE thesis_commerce.subscription_renewal_attempts SET unsigned_transaction='Ag==' WHERE id=$1",[workerAttempt]),/immutable/);
  const recordWorker=(sig)=>as(null,()=>db.query("SELECT record_subscription_renewal_signature($1,$2)",[workerAttempt,sig]),"service_role");
  await assert.rejects(recordWorker("L".repeat(88)),/already used/);
  const workerSignature="M".repeat(88); await recordWorker(workerSignature); await recordWorker(workerSignature);
  await assert.rejects(recordWorker("N".repeat(88)),/Different signature/);
  const settleWorker=(result="confirmed",digest="e".repeat(64),slot=101)=>as(null,()=>db.query("SELECT settle_subscription_renewal($1,$2,$3,$4,$5)",[workerAttempt,workerSignature,digest,result,slot]),"service_role");
  await assert.rejects(settleWorker("confirmed","f".repeat(64)),/matching chain proof/);
  await assert.rejects(settleWorker("confirmed","e".repeat(64),99),/matching chain proof/);
  await settleWorker(); await settleWorker();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM thesis_commerce.subscription_periods WHERE subscription_id=$1",[workerSub])).rows[0].n,2,"settlement adds exactly one period");
  assert.equal((await claimWorker()).rows[0].w,null,"extended period is not due");
  await assert.rejects(settleWorker("failed"),/Different final proof/);
  // Repeat with the next boundary, then cancel after arming: receipt retained, no access restored.
  await db.exec("ALTER TABLE thesis_commerce.subscription_periods DISABLE TRIGGER subscription_periods_immutable");
  await db.query("UPDATE thesis_commerce.subscription_periods SET period_start=period_start-interval '1 month'+interval '1 minute',period_end=period_end-interval '1 month'+interval '1 minute' WHERE subscription_id=$1",[workerSub]);
  await db.exec("ALTER TABLE thesis_commerce.subscription_periods ENABLE TRIGGER subscription_periods_immutable");
  const afterClaim=(await claimWorker()).rows[0].w; assert(afterClaim);
  await as(null,()=>db.query("SELECT arm_subscription_renewal($1,$2,$3,$4,$5)",[afterClaim.attempt.id,afterClaim.attempt.lease_token,"AQ==","c".repeat(64),200]),"service_role");
  await as(c,()=>db.query("SELECT cancel_creator_subscription($1)",[workerSub]));
  await as(null,()=>db.query("SELECT record_subscription_renewal_signature($1,$2)",[afterClaim.attempt.id,"P".repeat(88)]),"service_role");
  await as(null,()=>db.query("SELECT settle_subscription_renewal($1,$2,$3,$4,$5)",[afterClaim.attempt.id,"P".repeat(88),"c".repeat(64),"confirmed",201]),"service_role");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM thesis_commerce.subscription_periods WHERE subscription_id=$1",[workerSub])).rows[0].n,2,"cancellation cannot be reactivated by in-flight settlement");
  assert.equal((await claimWorker()).rows[0].w,null);

  const makeWorkerSub=async(sig,suffix)=>{
   const sub=crypto.randomUUID(),token=crypto.randomUUID();
   await prepareDirect(c,sidC,sub,"subscription",latestPlan,directQuote(sub,"subscription",latestPlan,c,"4000000")); await settleDirect(c,sidC,sub,sig.repeat(88));
   await as(null,()=>db.query("SELECT prepare_subscription_renewal_consent($1,$2,$3,$4,$5,$6,$7)",[c,sidC,sub,token,treasury,"billing","policy-owner"]),"service_role");
   for(const [kind,id] of [["policy","policy-"+suffix],["signer","signer-"+suffix]]) await as(null,()=>db.query("SELECT record_subscription_renewal_resource($1,$2,$3,$4,$5,$6)",[c,sidC,sub,token,kind,id]),"service_role");
   await as(null,()=>db.query("SELECT confirm_subscription_renewal_consent($1,$2,$3)",[c,sidC,sub]),"service_role");
   await db.exec("ALTER TABLE thesis_commerce.subscription_periods DISABLE TRIGGER subscription_periods_immutable");
   await db.query("UPDATE thesis_commerce.subscription_periods SET period_start=date_trunc('day',now())-interval '1 month',period_end=date_trunc('day',now()) WHERE subscription_id=$1",[sub]);
   await db.exec("ALTER TABLE thesis_commerce.subscription_periods ENABLE TRIGGER subscription_periods_immutable");
   return sub;
  };
  const failedSub=await makeWorkerSub("Q","failure"), firstLease=crypto.randomUUID(), failedClaim=(await claimWorker(firstLease)).rows[0].w;
  await db.query("UPDATE thesis_commerce.subscription_renewal_attempts SET lease_until=now()-interval '1 second' WHERE id=$1",[failedClaim.attempt.id]);
  const newLease=crypto.randomUUID(), reclaimed=(await claimWorker(newLease)).rows[0].w;
  assert.equal(reclaimed.attempt.id,failedClaim.attempt.id,"unsent expired lease reuses attempt");
  assert.equal((await as(null,()=>db.query("SELECT arm_subscription_renewal($1,$2,$3,$4,$5) AS ok",[reclaimed.attempt.id,firstLease,"AQ==","d".repeat(64),300]),"service_role")).rows[0].ok,false);
  await as(null,()=>db.query("SELECT arm_subscription_renewal($1,$2,$3,$4,$5)",[reclaimed.attempt.id,newLease,"AQ==","d".repeat(64),300]),"service_role");
  await as(null,()=>db.query("SELECT record_subscription_renewal_signature($1,$2)",[reclaimed.attempt.id,"R".repeat(88)]),"service_role");
  await as(null,()=>db.query("SELECT settle_subscription_renewal($1,$2,$3,$4,$5)",[reclaimed.attempt.id,"R".repeat(88),"d".repeat(64),"failed",301]),"service_role");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM thesis_commerce.subscription_periods WHERE subscription_id=$1",[failedSub])).rows[0].n,1,"failed chain payment cannot extend access");
  assert.equal((await claimWorker()).rows[0].w,null,"failed submission cannot be charged again automatically");
  await as(c,()=>db.query("SELECT cancel_creator_subscription($1)",[failedSub]));
  const preCancelSub=await makeWorkerSub("S","pre-cancel"), beforeCancel=(await claimWorker()).rows[0].w;
  await as(c,()=>db.query("SELECT cancel_creator_subscription($1)",[preCancelSub]));
  assert.equal((await as(null,()=>db.query("SELECT arm_subscription_renewal($1,$2,$3,$4,$5) AS ok",[beforeCancel.attempt.id,beforeCancel.attempt.lease_token,"AQ==","b".repeat(64),400]),"service_role")).rows[0].ok,false,"cancellation before arming prevents send");
  assert.equal((await db.query("SELECT status FROM thesis_commerce.subscription_renewal_attempts WHERE id=$1",[beforeCancel.attempt.id])).rows[0].status,"cancelled");
  console.log("Renewal execution: gates, due boundaries, one leased attempt, immutable submission identity, uncertain blocking, duplicate proofs, period extension and in-flight cancellation passed.");

  console.log(
    "Direct checkout: backend-only settlement, price/author isolation, receipt privacy, no pre-payment grants, lifetime purchase, monthly access, cancellation races and failed payments passed.",
  );
  console.log(
    "Protected publishing: public teaser isolation, private bodies/images/discussion, ownership, idempotency, atomic rollback, Super access and immutability passed.",
  );
  console.log(
    "Inner Thesians: private records, real paid-period access, expiry, cancellation, member-only lists, immutable pricing, Premium lifetime access and Super purchase denial passed.",
  );
  // A public-schema restore must not leave checkout wrappers or receipt columns broadly accessible.
  const checkoutSnapshot = async () =>
    (
      await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.research_payments x) AS payments,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.research_entitlements x) AS entitlements,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM thesis_commerce.creator_subscriptions x) AS memberships,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM thesis_commerce.subscription_periods x) AS periods,
      (SELECT md5(string_agg(pg_get_functiondef(p.oid),'' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce')) AS bodies,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename='research_payments') AS policies`)
    ).rows[0];
  const checkoutBefore = await checkoutSnapshot();
  await db.exec(`GRANT ALL ON public.research_payments TO anon,authenticated,service_role;
      GRANT SELECT(session_id,quote,message_digest) ON public.research_payments TO authenticated;
      GRANT EXECUTE ON FUNCTION public.prepare_direct_research_payment(uuid,uuid,uuid,text,uuid,jsonb,text),public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint),public.my_creator_membership(uuid) TO anon,authenticated,service_role;`);
  const verifyCheckout = async () =>
    (
      await db.query(
        await readFile("supabase/verify_direct_research_checkout.sql", "utf8"),
      )
    ).rows[0];
  assert(Object.values(await verifyCheckout()).some((v) => !v));
  const permissionRepair = files.find((x) =>
    x.endsWith("_repair_research_checkout_permissions.sql"),
  );
  assert(permissionRepair);
  await db.exec(
    await readFile("supabase/migrations/" + permissionRepair, "utf8"),
  );
  assert(Object.values(await verifyCheckout()).every(Boolean));
  assert.deepEqual(
    await checkoutSnapshot(),
    checkoutBefore,
    "repair changes only permissions",
  );
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(
      as(
        b,
        () =>
          db.query(
            "SELECT settle_direct_research_payment($1,$2,$3,$4,$5,$6,$7)",
            [
              crypto.randomUUID(),
              b,
              sidB,
              "S".repeat(88),
              "d".repeat(64),
              "confirmed",
              123,
            ],
          ),
        role,
      ),
      /permission denied/,
    );
    await assert.rejects(
      as(
        b,
        () =>
          db.query(
            "SELECT prepare_direct_research_payment($1,$2,$3,$4,$5,$6,$7)",
            [crypto.randomUUID(), b, sidB, "premium", paidId, {}, "d".repeat(64)],
          ),
        role,
      ),
      /permission denied/,
    );
    await assert.rejects(
      as(
        b,
        () =>
          db.query(
            "SELECT quote,session_id,message_digest FROM public.research_payments",
          ),
        role,
      ),
      /permission denied/,
    );
  }
  await assert.rejects(
    as(null, () => db.query("SELECT my_creator_membership($1)", [a])),
    /permission denied/,
  );
  await as(b, () => db.query("SELECT id,status FROM public.research_payments"));
  await as(b, () => db.query("SELECT my_creator_membership($1)", [a]));
  await as(
    null,
    () => db.query("SELECT quote FROM public.research_payments"),
    "service_role",
  );
  // Reapplying the grant-only repair is harmless and retains the existing data.
  await db.exec(
    await readFile("supabase/migrations/" + permissionRepair, "utf8"),
  );
  assert.deepEqual(await checkoutSnapshot(), checkoutBefore);
  await verifyCommerceFeeMigration(db, {as,a,b,c,sidB,sidC,paidData,publishPaid,prepareDirect,directQuote,settleDirect});
  console.log(
    "Monetization database: preservation, ownership, edition isolation, stablecoin validation, idempotency, lifetime grants, opt-in updates and restrictive Storage permissions passed.",
  );
} finally {
  await db.close();
}
