// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import {
  prepareCgReference,
  readCgCandles,
  parseCgReference,
  checkCgReadiness,
} from "../../supabase/functions/automatic-settlement/coingecko";
import { runSettlementBatch } from "../../supabase/functions/automatic-settlement/worker";
import { checkCgCoinPrice } from "@/lib/coingecko-price-evidence.server";
import { publicationInputSchema } from "@/lib/thesis-input";
import { settlementCriteria } from "@/lib/settlement-input";

const start = Date.parse("2026-12-01T00:00:00Z") / 1000,
  end = start + 3 * 3600;
const config = { proKey: "fixture-analyst-key" };
const coin = {
  provider: "coingecko",
  version: 2,
  kind: "coin",
  coinId: "bitcoin",
  intervalSeconds: 3600,
  confirmationDelaySeconds: 172800,
} as const;
const token = "So11111111111111111111111111111111111111112",
  pool = "11111111111111111111111111111111";
const contract = {
  provider: "coingecko",
  version: 2,
  kind: "pool",
  intervalSeconds: 1,
  confirmationDelaySeconds: 172800,
  network: "solana",
  token,
  pool,
  side: "quote",
} as const;
const poolData = {
  id: `solana_${pool}`,
  attributes: { address: pool, reserve_in_usd: "50000" },
  relationships: {
    base_token: { data: { id: `solana_${pool}` } },
    quote_token: { data: { id: `solana_${token}` } },
  },
};
const bars = [
  [(start + 3600) * 1000, 90, 110, 80, 100],
  [end * 1000, 90, 110, 80, 95],
];
describe("CoinGecko verification provider", () => {
  it("does not contact providers when the Analyst secret is missing", async () => {
    const f = vi.fn();
    expect(await checkCgReadiness({ demoKey: "demo" }, f)).toMatchObject({
      configured: false,
      ready: false,
    });
    expect(f).not.toHaveBeenCalled();
  });
  it("does not disclose upstream error bodies or credentials in readiness results", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("private-key-error", { status: 401 }));
    const result = await checkCgReadiness(config, f);
    expect(result).toMatchObject({
      configured: true,
      ready: false,
      catalog: { accessible: false },
      pool: { accessible: false },
    });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(JSON.stringify(result)).not.toContain(config.proKey);
  });
  it("normalizes coin close timestamps from milliseconds without resampling or inventing missing hours", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json(bars));
    const r = await readCgCandles(coin, start, end, config, f);
    expect(r.candles).toEqual([
      [start + 3600, 90, 110, 80, 100],
      [end, 90, 110, 80, 95],
    ]);
    expect(r.source).toBe(
      `https://pro-api.coingecko.com/api/v3/coins/bitcoin/ohlc/range?vs_currency=usd&from=${start}&to=${end}&interval=hourly`,
    );
    expect(r.source).not.toContain(config.proKey);
    expect(f.mock.calls[0]?.[1]?.redirect).toBe("error");
    expect(f.mock.calls[0]?.[1]?.headers).toEqual({ "x-cg-pro-api-key": config.proKey });
  });
  it("requests exact old hourly ranges without substituting nearby candles", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json(bars));
    const oldStart = start - 40 * 86400;
    expect((await readCgCandles(coin, oldStart, oldStart + 3600, config, f)).candles).toEqual([]);
    expect(String(f.mock.calls[0]?.[0])).toBe(
      `https://pro-api.coingecko.com/api/v3/coins/bitcoin/ohlc/range?vs_currency=usd&from=${oldStart}&to=${oldStart + 3600}&interval=hourly`,
    );
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("requests the exact token address and checks inverted quote charts against the returned series base", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [poolData] }))
      .mockResolvedValueOnce(Response.json({ data: poolData }))
      .mockResolvedValueOnce(
        Response.json({
          data: { attributes: { ohlcv_list: [[start, 90, 110, 80, 100, 500]] } },
          meta: { base: { address: token } },
        }),
      );
    const ref = await prepareCgReference({ network: "solana", token }, config, f);
    expect(ref).toEqual(contract);
    expect((await readCgCandles(ref, start, start + 3, config, f)).candles).toEqual([
      [start + 1, 90, 110, 80, 100, 500],
    ]);
    expect(String(f.mock.calls[2]?.[0])).toContain(`token=${token}`);
    expect(String(f.mock.calls[2]?.[0])).toContain("include_empty_intervals=false");
  });
  it("rejects bad references, path injection and unsupported configurations before requests", async () => {
    for (const r of [
      { ...coin, coinId: undefined },
      { ...coin, version: 1 },
      { ...coin, intervalSeconds: 14400 },
      { ...coin, confirmationDelaySeconds: 0 },
      { ...contract, intervalSeconds: 60 },
      { ...coin, coinId: "../secret" },
      { ...coin, coinId: "cmc-1" },
      { ...contract, network: "unknown" },
      { ...contract, pool: "../../key" },
    ])
      expect(() => parseCgReference(r)).toThrow();
    const f = vi.fn();
    await expect(readCgCandles(coin, start, end, {}, f)).rejects.toThrow("not configured");
    await expect(readCgCandles(coin, start + 1, end, config, f)).rejects.toThrow("window");
    await expect(readCgCandles(coin, start, end, { demoKey: "demo" }, f)).rejects.toThrow(
      "not configured",
    );
    await expect(readCgCandles(coin, start, start + 745 * 3600, config, f)).rejects.toThrow();
    await expect(readCgCandles(contract, start, start + 1000, config, f)).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects the other token's chart even when the pool itself is valid", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: poolData }))
      .mockResolvedValueOnce(
        Response.json({
          data: { attributes: { ohlcv_list: [[start, 90, 110, 80, 100, 500]] } },
          meta: { base: { address: pool }, quote: { address: token } },
        }),
      );
    await expect(readCgCandles(contract, start, start + 3, config, f)).rejects.toThrow(
      "different historical token",
    );
  });
  it("requires the pinned pool's original token and side rather than switching pools", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: { ...poolData, relationships: {} } }));
    await expect(readCgCandles(contract, start, start + 3, config, f)).rejects.toThrow(
      "Pinned pool",
    );
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("rejects duplicates, bad OHLC and unaligned hourly data", async () => {
    for (const rows of [
      [bars[0], bars[0]],
      [[(start + 3600) * 1000, 90, 100, 80, 110]],
      [[(start + 1800) * 1000, 90, 110, 80, 100]],
    ])
      await expect(
        readCgCandles(coin, start, end, config, async () => Response.json(rows)),
      ).rejects.toThrow();
  });
  it("uses the original catalog ID and exact hourly deadline in reviewer evidence", async () => {
    const p = {
      verification_provider: "coingecko",
      market_token_id: "bitcoin",
      ticker: "BTC",
      asset_name: "Bitcoin",
      position: "Bearish",
      target_price: 95,
      created_at: new Date(start * 1000).toISOString(),
      expires_at: new Date(end * 1000 + 30_000).toISOString(),
    };
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json([bars[1]]));
    expect(
      await checkCgCoinPrice(p, f, new Date((end + 48 * 3600 + 60) * 1000), config),
    ).toMatchObject({
      provider: "coingecko-coin",
      mode: "deadline",
      price: 95,
      targetMet: true,
    });
    await expect(
      checkCgCoinPrice(
        p,
        async () => Response.json([bars[0]]),
        new Date((end + 48 * 3600 + 60) * 1000),
        config,
      ),
    ).rejects.toThrow("missing");
  });
  it("keeps the deadline pending until exactly 48 hours after its close", async () => {
    const p = {
      verification_provider: "coingecko",
      market_token_id: "bitcoin",
      ticker: "BTC",
      asset_name: "Bitcoin",
      position: "Bullish",
      target_price: 95,
      created_at: new Date(start * 1000).toISOString(),
      expires_at: new Date(end * 1000).toISOString(),
    };
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json([bars[1]]));
    await expect(
      checkCgCoinPrice(p, f, new Date((end + 172800) * 1000 - 1), config),
    ).rejects.toThrow("48-hour");
    expect(f).not.toHaveBeenCalled();
    expect(await checkCgCoinPrice(p, f, new Date((end + 172800) * 1000), config)).toMatchObject({
      mode: "deadline",
      price: 95,
    });
  });
  it("dispatches new jobs to the CoinGecko database function without a Coinbase fallback", async () => {
    const job = {
      thesisId: "id",
      lease: "lease",
      provider: "coingecko",
      reference: coin,
      start: new Date(start * 1000).toISOString(),
      end: new Date(end * 1000).toISOString(),
    };
    const rpc = vi.fn().mockResolvedValueOnce([job]).mockResolvedValueOnce({ state: "settled" });
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json(bars));
    expect((await runSettlementBatch(rpc, f, () => (end + 49 * 3600) * 1000, config)).settled).toBe(
      1,
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "thesis_record_coingecko_settlement",
      expect.objectContaining({
        _source: expect.stringContaining("coingecko.com"),
        _candles: expect.any(Array),
      }),
    );
    const failed = vi
      .fn()
      .mockResolvedValueOnce([job])
      .mockResolvedValueOnce({ state: "provider_error" });
    const unavailable = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("private", { status: 429 }));
    expect(
      (await runSettlementBatch(failed, unavailable, () => (end + 49 * 3600) * 1000, config))
        .settled,
    ).toBe(0);
    expect(failed).toHaveBeenLastCalledWith("thesis_record_coingecko_settlement", {
      _thesis_id: "id",
      _lease: "lease",
      _candles: null,
    });
    expect(unavailable).toHaveBeenCalledTimes(1);
  });
  it("does not fetch or grade a job before its 48-hour delay", async () => {
    const rpc = vi.fn().mockResolvedValueOnce([
      {
        provider: "coingecko",
        reference: coin,
        end: new Date(end * 1000).toISOString(),
        start: new Date(start * 1000).toISOString(),
      },
    ]);
    const f = vi.fn();
    expect((await runSettlementBatch(rpc, f, () => (end + 47 * 3600) * 1000, config)).settled).toBe(
      0,
    );
    expect(f).not.toHaveBeenCalled();
  });
  it("accepts contract automatic rules and rejects new legacy rules", () => {
    const input = {
      publication_id: crypto.randomUUID(),
      market_identity: { network: "solana", address: token },
      asset: "Solana",
      ticker: "SOL",
      position: "Bullish",
      headline: "A measurable future target",
      reasoning: "A sufficiently detailed explanation for the price target.",
      conviction: 7,
      horizon: "1 month",
      target: "100",
      evidence: [],
      settlement_rule: "cg_deadline_close",
      invalidation: settlementCriteria("cg_deadline_close"),
    };
    expect(publicationInputSchema.safeParse(input).success).toBe(true);
    expect(
      publicationInputSchema.safeParse({
        ...input,
        settlement_rule: "deadline_close",
        invalidation: settlementCriteria("deadline_close"),
      }).success,
    ).toBe(false);
  });
});
