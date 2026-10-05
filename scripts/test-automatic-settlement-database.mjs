import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const user = "11111111-1111-4111-8111-111111111111";
const criteria = (rule) =>
  `Automatic rule: ${rule}. Only Coinbase USD one-minute closing prices and the original target/deadline decide this prediction; no additional invalidation conditions.`;
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    `CREATE ROLE service_role; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`,
  );
  const files = await readdir("supabase/migrations");
  for (const suffix of [
    "_complete_thesis_architecture.sql",
    "_public_profiles.sql",
    "_prediction_resolution.sql",
    "_restrict_resolution_function_grants.sql",
    "_token_tracking.sql",
    "_unified_markets.sql",
  ])
    await db.exec(
      await readFile("supabase/migrations/" + files.find((n) => n.endsWith(suffix)), "utf8"),
    );
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [user]);
  const legacy = (
    await db.query(
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at) VALUES($1,'Bitcoin','BTC','Bullish','Legacy original prediction',repeat('r',60),7,'1 month','100','Original non-price conditions',now()+interval '1 month') RETURNING *`,
      [user],
    )
  ).rows[0];
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((n) => n.endsWith("_automatic_settlement.sql")),
      "utf8",
    ),
  );
  const after = (await db.query("SELECT * FROM theses WHERE id=$1", [legacy.id])).rows[0];
  assert.equal(after.settlement_rule, null);
  assert.equal(after.resolution_method, null);
  delete after.settlement_rule;
  delete after.resolution_method;
  assert.deepEqual(after, legacy);
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM thesis_private.settlement_jobs")).rows[0].n,
    0,
  );
  for (const role of ["anon", "authenticated"])
    for (const f of ["thesis_claim_settlements()", "thesis_record_settlement(uuid,uuid,jsonb)"])
      assert.equal(
        (
          await db.query(`SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed`, [
            role,
            "public." + f,
          ])
        ).rows[0].allowed,
        false,
      );
  assert.equal(
    (
      await db.query(
        `SELECT has_function_privilege('service_role','public.thesis_claim_settlements()','EXECUTE') AS allowed`,
      )
    ).rows[0].allowed,
    true,
  );
  const insert = async (rule, overrides = {}) => {
    const result = await db.query(
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,settlement_rule) VALUES($1,$2,$3,$4,'An automatic price prediction',repeat('r',60),7,'1 month',$5,$6,now()+interval '1 month',$7,$8) RETURNING *`,
      [
        user,
        overrides.asset ?? "Bitcoin",
        overrides.ticker ?? "BTC",
        overrides.position ?? "Bullish",
        overrides.target ?? "100",
        overrides.invalidation ?? criteria(rule),
        overrides.token ?? "bitcoin",
        rule,
      ],
    );
    return result.rows[0];
  };
  await assert.rejects(insert("reach_close", { invalidation: "A free-form extra condition" }));
  await assert.rejects(insert("reach_close", { asset: "Another Bitcoin", token: "bitcoin" }));
  await assert.rejects(insert("reach_close", { target: "" }));
  const origin = Math.floor(Date.now() / 60000) * 60 - 300;
  async function fixture(rule, position = "Bullish", expired = true) {
    const t = await insert(rule, { position });
    // Test-only historical fixtures. Production migration never disables a trigger.
    await db.exec("ALTER TABLE theses DISABLE TRIGGER USER");
    await db.query(
      "UPDATE theses SET created_at=to_timestamp($1),expires_at=to_timestamp($2) WHERE id=$3",
      [origin, expired ? origin + 180 : origin + 3600, t.id],
    );
    await db.exec("ALTER TABLE theses ENABLE TRIGGER USER");
    await db.query(
      "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1),next_check=now() WHERE thesis_id=$2",
      [origin, t.id],
    );
    return t.id;
  }
  const claim = async () =>
    (await db.query("SELECT public.thesis_claim_settlements() AS jobs")).rows[0].jobs;
  const record = async (j, c) =>
    (
      await db.query("SELECT public.thesis_record_settlement($1,$2,$3) AS result", [
        j.thesisId,
        j.lease,
        c,
      ])
    ).rows[0].result;
  const candle = (time, price) => [
    time,
    Math.min(price, 80),
    Math.max(price, 120),
    price,
    price,
    1,
  ];
  const t1 = await fixture("reach_close");
  let job = (await claim())[0];
  assert.equal((await claim()).length, 0); // An active lease cannot be claimed twice.
  await assert.rejects(record({ ...job, lease: crypto.randomUUID() }, [candle(origin, 110)]));
  await assert.rejects(record(job, [[origin, 1, 2, 3, "not-a-number", 1]]));
  assert.equal((await record(job, [candle(origin + 60, 110)])).outcome, "correct"); // A hit needs evidence, not complete miss coverage.
  const settled = (await db.query("SELECT * FROM theses WHERE id=$1", [t1])).rows[0];
  assert.equal(settled.resolution_method, "automatic");
  assert.equal(settled.resolution_accuracy_eligible, true);
  assert.equal(settled.status, "resolved");
  await assert.rejects(
    db.query("UPDATE theses SET prediction_outcome='incorrect' WHERE id=$1", [t1]),
  );
  await assert.rejects(db.query("DELETE FROM thesis_settlement_evidence WHERE thesis_id=$1", [t1]));
  await assert.rejects(record(job, [candle(origin + 60, 110)]));
  const t2 = await fixture("reach_close");
  job = (await claim())[0];
  assert.equal(
    (await record(job, [candle(origin, 90), candle(origin + 120, 90)])).state,
    "data_gap",
  );
  assert.equal(
    (await db.query("SELECT prediction_outcome FROM theses WHERE id=$1", [t2])).rows[0]
      .prediction_outcome,
    null,
  );
  await db.query("UPDATE thesis_private.settlement_jobs SET next_check=now() WHERE thesis_id=$1", [
    t2,
  ]);
  job = (await claim())[0];
  assert.equal(
    (await record(job, [candle(origin, 90), candle(origin + 60, 90), candle(origin + 120, 90)]))
      .outcome,
    "incorrect",
  );
  const t3 = await fixture("deadline_close", "Bearish");
  job = (await claim())[0];
  assert.equal(
    (await record(job, [candle(origin, 200), candle(origin + 120, 90)])).outcome,
    "correct",
  ); // Earlier prices do not decide deadline rule.
  const t4 = await fixture("deadline_close");
  job = (await claim())[0];
  assert.equal((await record(job, [candle(origin + 120, 90)])).outcome, "incorrect");
  const t5 = await fixture("reach_close", "Bullish", false);
  job = (await claim())[0];
  assert.equal((await record(job, null)).state, "provider_error");
  await assert.rejects(
    db.query("UPDATE theses SET settlement_rule='deadline_close' WHERE id=$1", [t5]),
  );

  const t6 = await fixture("reach_close", "Bullish", false);
  job = (await claim())[0];
  const currentEnd = Math.floor(Date.now() / 60000) * 60;
  const openCandles = Array.from({ length: (currentEnd - origin) / 60 }, (_, i) =>
    candle(origin + i * 60, 90),
  );
  assert.equal((await record(job, openCandles)).state, "waiting");
  assert.equal(
    (await db.query("SELECT prediction_outcome FROM theses WHERE id=$1", [t6])).rows[0]
      .prediction_outcome,
    null,
  );
  const t7 = await fixture("reach_close");
  const oldStart = origin - 360 * 60;
  await db.exec("ALTER TABLE theses DISABLE TRIGGER USER");
  await db.query("UPDATE theses SET created_at=to_timestamp($1) WHERE id=$2", [oldStart, t7]);
  await db.exec("ALTER TABLE theses ENABLE TRIGGER USER");
  await db.query(
    "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1) WHERE thesis_id=$2",
    [oldStart, t7],
  );
  job = (await claim())[0];
  assert.equal(
    (
      await record(
        job,
        Array.from({ length: 299 }, (_, i) => candle(oldStart + i * 60, 90)),
      )
    ).state,
    "waiting",
  );
  await db.query("UPDATE thesis_private.settlement_jobs SET next_check=now() WHERE thesis_id=$1", [
    t7,
  ]);
  job = (await claim())[0];
  assert.equal(
    (
      await record(
        job,
        Array.from({ length: 64 }, (_, i) => candle(oldStart + (299 + i) * 60, 90)),
      )
    ).outcome,
    "incorrect",
  );
  await assert.rejects(
    db.query(
      "UPDATE theses SET resolved_at=now(),resolution='Fake independent override' WHERE id=$1",
      [t6],
    ),
  );
  const stats = (await db.query("SELECT * FROM thesis_profile_stats($1)", [user])).rows[0];
  assert.equal(Number(stats.eligible), 5);
  assert.equal(Number(stats.correct), 2);
  await db.exec("SET ROLE anon");
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM thesis_settlement_evidence")).rows[0].n,
    8,
  );
  const status = (await db.query("SELECT thesis_settlement_status($1) AS s", [t5])).rows[0].s;
  assert.equal(status.state, "provider_error");
  assert.equal(status.lease, undefined);
  await assert.rejects(db.query("SELECT * FROM thesis_private.settlement_jobs"));
  await db.exec("RESET ROLE");
  console.log(
    "Automatic settlement SQL: original data, access, rules, leases, evidence, hits, misses, gaps, retries, immutability and real accuracy verified.",
  );
} finally {
  await db.close();
}
