// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- SQL fixtures are checked with runtime assertions. */
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { settlementCriteria } from "@/lib/settlement-input";
import { cgEvidenceUrl } from "../../supabase/functions/automatic-settlement/coingecko";
const user = "11111111-1111-4111-8111-111111111111";
const reviewer = "22222222-2222-4222-8222-222222222222";
const coin = {
  provider: "coingecko",
  version: 2,
  kind: "coin",
  coinId: "bitcoin",
  intervalSeconds: 3600,
  confirmationDelaySeconds: 172800,
} as const;
const token = "So11111111111111111111111111111111111111112";
const pool = "11111111111111111111111111111111";
const contract = {
  provider: "coingecko",
  version: 2,
  kind: "pool",
  intervalSeconds: 1,
  confirmationDelaySeconds: 172800,
  network: "solana",
  token,
  pool,
  side: "base",
} as const;
let db: PGlite, legacy: Record<string, any>, legacyJob: Record<string, any>;
const origin = Math.floor(Date.now() / 3600_000) * 3600 - 72 * 3600;
async function insert(rule = "cg_reach_close", changes: Record<string, any> = {}) {
  const ref = changes["reference"] ?? coin;
  return (
    await db.query<any>(
      `INSERT INTO public.theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,market_identity,settlement_rule,verification_reference)
   VALUES($1,'Bitcoin','BTC',$2,'An objective price prediction',repeat('r',60),7,'1 month','100',$3,now()+interval '1 month',$4,$5,$6,$7) RETURNING *`,
      [
        user,
        changes["position"] ?? "Bullish",
        changes["invalidation"] ?? settlementCriteria(rule as any),
        ref.kind === "coin" ? (changes["coinId"] ?? ref.coinId) : null,
        ref.kind === "pool"
          ? (changes["identity"] ?? { network: ref.network, address: ref.token })
          : null,
        rule,
        ref,
      ],
    )
  ).rows[0];
}
async function fixture(rule = "cg_reach_close", changes: Record<string, any> = {}) {
  const t = await insert(rule, changes);
  // Test fixtures only: production never changes publication times or disables triggers.
  await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
  await db.query(
    "UPDATE public.theses SET created_at=to_timestamp($1),expires_at=to_timestamp($2) WHERE id=$3",
    [origin, changes["end"] ?? origin + 3 * (changes["reference"]?.intervalSeconds ?? 3600), t.id],
  );
  await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
  await db.query(
    "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1),next_check=now() WHERE thesis_id=$2",
    [origin, t.id],
  );
  return t;
}
async function claim(id: string) {
  await db.query(
    "UPDATE thesis_private.settlement_jobs SET next_check=now()+interval '1 year' WHERE thesis_id<>$1",
    [id],
  );
  const jobs = (await db.query<any>("SELECT public.thesis_claim_settlements() AS jobs")).rows[0]
    .jobs;
  return jobs.find((j: any) => j.thesisId === id);
}
function candle(time: number, price = 90) {
  return [time, price, price + 10, price - 10, price];
}
async function record(j: any, candles: any, source?: string) {
  return (
    await db.query<any>("SELECT public.thesis_record_coingecko_settlement($1,$2,$3,$4) AS r", [
      j.thesisId,
      j.lease,
      candles,
      source ??
        cgEvidenceUrl(j.reference, Date.parse(j.start) / 1000, Date.parse(j.end) / 1000, {
          proKey: "fixture",
        }),
    ])
  ).rows[0].r;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(`CREATE ROLE service_role; CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text);
    CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`);
  const files = await readdir("supabase/migrations");
  for (const suffix of [
    "_complete_thesis_architecture.sql",
    "_public_profiles.sql",
    "_prediction_resolution.sql",
    "_restrict_resolution_function_grants.sql",
    "_token_tracking.sql",
    "_unified_markets.sql",
    "_automatic_settlement.sql",
  ])
    await db.exec(
      await readFile(`supabase/migrations/${files.find((f) => f.endsWith(suffix))}`, "utf8"),
    );
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [user]);
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [reviewer]);
  await db.query("INSERT INTO thesis_private.resolution_reviewers(user_id) VALUES($1),($2)", [
    reviewer,
    user,
  ]);
  legacy = (
    await db.query<any>(
      `INSERT INTO public.theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id,settlement_rule)
   VALUES($1,'Bitcoin','BTC','Bullish','Legacy Coinbase prediction',repeat('r',60),7,'1 month','100',$2,now()+interval '1 month','bitcoin','reach_close') RETURNING *`,
      [user, settlementCriteria("reach_close")],
    )
  ).rows[0];
  legacyJob = (
    await db.query<any>("SELECT * FROM thesis_private.settlement_jobs WHERE thesis_id=$1", [
      legacy["id"],
    ])
  ).rows[0];
  await db.exec(
    await readFile("supabase/migrations/20261209010000_coingecko_verification.sql", "utf8"),
  );
}, 30_000);
afterAll(async () => {
  await db?.close();
});
describe("CoinGecko verification migration and settlement", () => {
  it("preserves every original field and existing job without silently changing oracle", async () => {
    const row = (await db.query<any>("SELECT * FROM public.theses WHERE id=$1", [legacy["id"]]))
      .rows[0];
    expect(row.verification_provider).toBeNull();
    expect(row.verification_reference).toBeNull();
    delete row.verification_provider;
    delete row.verification_reference;
    expect(row).toEqual(legacy);
    expect(
      (
        await db.query("SELECT * FROM thesis_private.settlement_jobs WHERE thesis_id=$1", [
          legacy["id"],
        ])
      ).rows[0],
    ).toEqual(legacyJob);
  });
  it("rejects new legacy rules, mismatched identities and invalid pool references", async () => {
    await expect(insert("reach_close")).rejects.toThrow();
    await expect(insert("cg_reach_close", { coinId: "ethereum" })).rejects.toThrow();
    await expect(
      insert("cg_reach_close", { invalidation: "Extra discretionary conditions" }),
    ).rejects.toThrow();
    await expect(
      insert("cg_reach_close", { reference: { ...contract, pool: "../secret" } }),
    ).rejects.toThrow();
    await expect(
      insert("cg_reach_close", {
        reference: contract,
        identity: { network: "base", address: `0x${"a".repeat(40)}` },
      }),
    ).rejects.toThrow();
  });
  it("rejects weaker policy versions, intervals and confirmation delays", async () => {
    for (const reference of [
      { ...coin, version: 1 },
      { ...coin, intervalSeconds: 14400 },
      { ...coin, confirmationDelaySeconds: 0 },
      { ...contract, intervalSeconds: 60 },
    ])
      await expect(insert("cg_reach_close", { reference })).rejects.toThrow();
  });
  it("rejects zero-volume second candles and keeps missing seconds pending", async () => {
    const t = await fixture("cg_reach_close", { reference: contract });
    const j = await claim(t.id);
    await expect(record(j, [[...candle(origin + 1), 0]])).rejects.toThrow();
    expect(
      (
        await record(j, [
          [...candle(origin + 1), 10],
          [...candle(origin + 3), 10],
        ])
      ).state,
    ).toBe("data_gap");
  });
  it("defaults new publications to CoinGecko and fixes their reference", async () => {
    const t = await insert();
    expect(t.verification_provider).toBe("coingecko");
    await expect(
      db.query("UPDATE public.theses SET verification_provider=NULL WHERE id=$1", [t.id]),
    ).rejects.toThrow("immutable");
    await expect(
      db.query("UPDATE public.theses SET verification_reference=$1 WHERE id=$2", [
        { ...coin, coinId: "ethereum" },
        t.id,
      ]),
    ).rejects.toThrow("immutable");
  });
  it("accepts a pinned Solana pool and preserves it in public evidence", async () => {
    const t = await fixture("cg_reach_close", { reference: contract });
    const j = await claim(t.id);
    expect(j.reference).toEqual(contract);
    expect(j.provider).toBe("coingecko");
    expect((await record(j, [[...candle(origin + 1, 101), 100]])).outcome).toBe("correct");
    const e = (
      await db.query<any>("SELECT * FROM public.thesis_settlement_evidence WHERE thesis_id=$1", [
        t.id,
      ])
    ).rows[0];
    expect(e.verification_reference).toEqual(contract);
    expect(e.candle_format).toBe("close_seconds_open_high_low_close_volume");
    expect(e.source).toContain("api.coingecko.com");
  });
  it("enforces service-only recording and denies direct access to the legacy bypass", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        (
          await db.query<any>(
            "SELECT has_function_privilege($1,'public.thesis_record_legacy_settlement(uuid,uuid,jsonb)','EXECUTE') AS allowed",
            [role],
          )
        ).rows[0].allowed,
      ).toBe(false);
    for (const role of ["anon", "authenticated"])
      expect(
        (
          await db.query<any>(
            "SELECT has_function_privilege($1,'public.thesis_record_coingecko_settlement(uuid,uuid,jsonb,text)','EXECUTE') AS allowed",
            [role],
          )
        ).rows[0].allowed,
      ).toBe(false);
    expect(
      (
        await db.query<any>(
          "SELECT has_function_privilege('service_role','public.thesis_record_coingecko_settlement(uuid,uuid,jsonb,text)','EXECUTE') AS allowed",
        )
      ).rows[0].allowed,
    ).toBe(true);
  });
  it("uses leases and prevents cross-oracle recording", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    expect(await claim(t.id)).toBeUndefined();
    await expect(record({ ...j, lease: crypto.randomUUID() }, [])).rejects.toThrow("lease");
    await expect(
      db.query("SELECT public.thesis_record_settlement($1,$2,$3)", [t.id, j.lease, []]),
    ).rejects.toThrow("Legacy oracle");
  });
  it("leaves incomplete misses unresolved without advancing the cursor", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    expect((await record(j, [candle(origin + 3600), candle(origin + 10800)])).state).toBe(
      "data_gap",
    );
    const row = (
      await db.query<any>("SELECT prediction_outcome FROM public.theses WHERE id=$1", [t.id])
    ).rows[0];
    expect(row.prediction_outcome).toBeNull();
    expect(
      Date.parse(
        (
          await db.query<any>(
            "SELECT cursor_at FROM thesis_private.settlement_jobs WHERE thesis_id=$1",
            [t.id],
          )
        ).rows[0].cursor_at,
      ),
    ).toBe(origin * 1000);
  });
  it("records provider errors as pending without creating evidence or outcomes", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    expect((await record(j, null)).state).toBe("provider_error");
    expect(
      (
        await db.query<any>(
          "SELECT count(*)::int AS n FROM public.thesis_settlement_evidence WHERE thesis_id=$1",
          [t.id],
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("requires complete coverage to grade an incorrect reach prediction", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    expect(
      (
        await record(
          j,
          [1, 2, 3].map((n) => candle(origin + n * 3600)),
        )
      ).outcome,
    ).toBe("incorrect");
    const row = (await db.query<any>("SELECT * FROM public.theses WHERE id=$1", [t.id])).rows[0];
    expect(row.resolution_accuracy_eligible).toBe(true);
    expect(row.resolution_method).toBe("automatic");
    expect(row.resolution_source).toContain("coingecko.com");
  });
  it("records a demonstrated hit even when other hours are missing, including bearish equality", async () => {
    const t = await fixture("cg_reach_close", { position: "Bearish" });
    const j = await claim(t.id);
    expect((await record(j, [candle(origin + 7200, 100)])).outcome).toBe("correct");
  });
  it("deadline mode checks only the last fully completed hourly candle", async () => {
    const t = await fixture("cg_deadline_close");
    const j = await claim(t.id);
    expect(Date.parse(j.start)).toBe((origin + 7200) * 1000);
    await expect(record(j, [candle(origin + 3600, 110)])).rejects.toThrow("outside");
    expect((await record(j, [candle(origin + 10800, 90)])).outcome).toBe("incorrect");
  });
  it("rejects duplicate, unaligned, inconsistent candles and unrelated source URLs atomically", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    const c = candle(origin + 3600);
    for (const rows of [
      [c, c],
      [[origin + 60, 90, 100, 80, 90]],
      [[origin + 3600, 200, 100, 80, 90]],
      [[origin + 3600, 90, 100, 80, "bad"]],
    ])
      await expect(record(j, rows)).rejects.toThrow();
    await expect(record(j, [c], "https://example.com/fake")).rejects.toThrow("evidence URL");
    expect(
      (
        await db.query<any>(
          "SELECT count(*)::int AS n FROM public.thesis_settlement_evidence WHERE thesis_id=$1",
          [t.id],
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("does not lease candles before the 48-hour grading delay", async () => {
    const t = await fixture();
    await db.query(
      "UPDATE thesis_private.settlement_jobs SET cursor_at=date_trunc('hour',now()-interval '1 hour') WHERE thesis_id=$1",
      [t.id],
    );
    expect(await claim(t.id)).toBeUndefined();
  });
  it("protects settled outcomes and evidence against edits and duplicate retries", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    await record(j, [candle(origin + 3600, 101)]);
    await expect(record(j, [candle(origin + 3600, 101)])).rejects.toThrow("lease");
    await expect(
      db.query("UPDATE public.theses SET prediction_outcome='incorrect' WHERE id=$1", [t.id]),
    ).rejects.toThrow("immutable");
    await expect(
      db.query("DELETE FROM public.thesis_settlement_evidence WHERE thesis_id=$1", [t.id]),
    ).rejects.toThrow("append-only");
  });
  it("retains legacy Coinbase claims and settlement under their original minute rule", async () => {
    const t = legacy;
    const minute = Math.floor(Date.now() / 60_000) * 60 - 180;
    await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
    await db.query(
      "UPDATE public.theses SET created_at=to_timestamp($1),expires_at=to_timestamp($2) WHERE id=$3",
      [minute, minute + 120, t["id"]],
    );
    await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
    await db.query(
      "UPDATE thesis_private.settlement_jobs SET cursor_at=to_timestamp($1),next_check=now() WHERE thesis_id=$2",
      [minute, t["id"]],
    );
    const j = await claim(t["id"]);
    expect(j.product).toBe("BTC-USD");
    expect(j.provider).toBeUndefined();
    await expect(record(j, [], "https://example.com")).rejects.toThrow("legacy prediction");
    const result = (
      await db.query<any>("SELECT public.thesis_record_settlement($1,$2,$3) AS r", [
        t["id"],
        j.lease,
        [[minute, 80, 120, 100, 110, 1]],
      ])
    ).rows[0].r;
    expect(result.outcome).toBe("correct");
    const row = (await db.query<any>("SELECT * FROM public.theses WHERE id=$1", [t["id"]])).rows[0];
    expect(row.verification_provider).toBeNull();
    expect(row.resolution_source).toContain("coinbase.com");
    expect(row.settlement_rule).toBe("reach_close");
    expect(row.invalidation).toBe(settlementCriteria("reach_close"));
  });
  it("adds eligible CoinGecko results to the existing accuracy denominator", async () => {
    const t = await fixture();
    const j = await claim(t.id);
    const before = (await db.query<any>("SELECT * FROM public.thesis_profile_stats($1)", [user]))
      .rows[0];
    await record(j, [candle(origin + 3600, 101)]);
    const after = (await db.query<any>("SELECT * FROM public.thesis_profile_stats($1)", [user]))
      .rows[0];
    expect(Number(after.eligible)).toBe(Number(before.eligible) + 1);
    expect(Number(after.correct)).toBe(Number(before.correct) + 1);
  });
  it("keeps hourly windows in UTC even when a caller uses a fractional-offset timezone", async () => {
    await db.exec("SET TIME ZONE 'Asia/Kolkata'");
    try {
      const t = await fixture("cg_deadline_close");
      const j = await claim(t.id);
      expect(Date.parse(j.end) / 1000).toBe(origin + 10800);
      expect((await record(j, [candle(origin + 10800, 101)])).outcome).toBe("correct");
    } finally {
      await db.exec("SET TIME ZONE 'UTC'");
    }
  });
  it("requires fresh CoinGecko evidence for new reviewed accuracy and saves it as the primary source", async () => {
    const t = (
      await db.query<any>(
        `INSERT INTO public.theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at,market_token_id)
      VALUES($1,'Bitcoin','BTC','Bullish','A reviewed price prediction',repeat('r',60),7,'1 month','100','Original independently checked conditions',now()+interval '1 month','bitcoin') RETURNING *`,
        [user],
      )
    ).rows[0];
    // Historical test fixture only: the production path never backdates a publication.
    await db.exec("ALTER TABLE public.theses DISABLE TRIGGER USER");
    await db.query("UPDATE public.theses SET created_at=to_timestamp($1) WHERE id=$2", [
      origin,
      t.id,
    ]);
    await db.exec("ALTER TABLE public.theses ENABLE TRIGGER USER");
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
    const request = (
      await db.query<any>(
        `INSERT INTO public.thesis_resolution_requests(thesis_id,author_id,claimed_outcome,explanation,evidence_url)
      VALUES($1,$2,'correct',repeat('e',60),'https://example.com/author-evidence') RETURNING id`,
        [t.id, user],
      )
    ).rows[0].id;
    const stamp = Math.floor(Date.now() / 3600_000) * 3600 - 49 * 3600;
    const evidence = {
      provider: "coingecko-coin",
      intervalSeconds: 3600,
      confirmationDelaySeconds: 172800,
      product: "bitcoin",
      mode: "latest_close",
      price: 105,
      currency: "USD",
      target: 100,
      targetMet: true,
      observedAt: new Date(stamp * 1000).toISOString(),
      checkedAt: new Date().toISOString(),
      source: `https://pro-api.coingecko.com/api/v3/coins/bitcoin/ohlc/range?vs_currency=usd&from=${stamp - 3600}&to=${stamp}&interval=hourly`,
      candle: [stamp, 100, 110, 90, 105],
    };
    const review = (check: unknown) =>
      db.query(
        "SELECT public.thesis_review_resolution($1,'approved','correct',$2,'https://example.com/supplement',true,$3)",
        [request, "The original criteria and token identity were independently verified.", check],
      );
    await expect(review(evidence)).rejects.toThrow("own thesis");
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [reviewer]);
    for (const bad of [
      null,
      { ...evidence, provider: "coinbase" },
      { ...evidence, product: "ethereum" },
      { ...evidence, checkedAt: new Date(Date.now() - 3600_000).toISOString() },
      { ...evidence, source: "https://example.com/fake" },
      { ...evidence, target: 999 },
      { ...evidence, source: evidence.source.replace("interval=hourly", "interval=daily") },
      { ...evidence, price: 999 },
      { ...evidence, intervalSeconds: 14400 },
      { ...evidence, confirmationDelaySeconds: 0 },
      { ...evidence, source: evidence.source.replace("pro-api.", "api.") },
      {
        ...evidence,
        observedAt: new Date().toISOString(),
        candle: [Date.now() / 1000, 100, 110, 90, 105],
      },
    ])
      await expect(review(bad)).rejects.toThrow();
    await review(evidence);
    const result = (
      await db.query<any>(
        "SELECT resolution_source,resolution_accuracy_eligible FROM public.theses WHERE id=$1",
        [t.id],
      )
    ).rows[0];
    expect(result.resolution_source).toBe(evidence.source);
    expect(result.resolution_accuracy_eligible).toBe(true);
    expect(
      (
        await db.query<any>(
          "SELECT price_check FROM public.thesis_resolution_requests WHERE id=$1",
          [request],
        )
      ).rows[0].price_check,
    ).toEqual(evidence);
    await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
    expect(
      (
        await db.query<any>(
          "SELECT has_function_privilege('authenticated','public.thesis_review_legacy_resolution(uuid,text,text,text,text,boolean,jsonb)','EXECUTE') AS allowed",
        )
      ).rows[0].allowed,
    ).toBe(false);
  });
});
