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
  console.log(
    "Inner Thesians: private records, real paid-period access, expiry, cancellation, member-only lists, immutable pricing, Premium lifetime access and Super purchase denial passed.",
  );
  console.log(
    "Monetization database: preservation, ownership, edition isolation, stablecoin validation, idempotency, lifetime grants, opt-in updates and restrictive Storage permissions passed.",
  );
} finally {
  await db.close();
}
