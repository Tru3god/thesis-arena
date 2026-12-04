// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { checkContractPrice } from "@/lib/contract-price-evidence.server";
import { checkPrice, type PricePrediction } from "@/lib/price-evidence.server";
import { priceEvidenceSchema } from "@/lib/resolution-input";

const now = new Date("2026-12-04T12:00:35Z");
const end = Date.parse("2026-12-04T12:00:00Z") / 1000;
const mint = "So11111111111111111111111111111111111111112";
const poolAddress = "11111111111111111111111111111111";
const secondPool = "22222222222222222222222222222222";
const identity = { network: "solana" as const, address: mint };
const prediction: PricePrediction = {
  ticker: "SOL",
  asset_name: "Solana",
  position: "Bullish",
  target_price: 100,
  created_at: "2026-12-01T00:00:00Z",
  expires_at: now.toISOString(),
  market_identity: identity,
};
const config = { demoKey: "test-demo-key" };
function pool(
  address = poolAddress,
  reserve: string | null = "2000",
  side = "base",
  token = `solana_${mint}`,
) {
  return {
    id: `solana_${address}`,
    attributes: { address, reserve_in_usd: reserve },
    relationships: {
      base_token: {
        data: { id: side === "base" ? token : `solana_${secondPool}` },
      },
      quote_token: {
        data: { id: side === "quote" ? token : `solana_${secondPool}` },
      },
    },
  };
}
const candle = [end - 60, 95, 110, 90, 105, 1000];
function history(rows = [candle], side = "base", address = mint) {
  return {
    data: { attributes: { ohlcv_list: rows } },
    meta: {
      base: { address: side === "base" ? address : secondPool },
      quote: { address: side === "quote" ? address : secondPool },
    },
  };
}
function fetcher(pools: unknown = { data: [pool()] }, candles: unknown = history()) {
  return vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(pools))
    .mockResolvedValueOnce(Response.json(candles));
}
describe("Contract-specific reviewed price evidence", () => {
  it("records exact deadline close, full identity, pool and raw candle without an outcome", async () => {
    const f = fetcher();
    const evidence = await checkContractPrice(prediction, f, now, config);
    expect(evidence).toMatchObject({
      provider: "coingecko-onchain",
      mode: "deadline",
      identity,
      pool: { network: "solana", address: poolAddress },
      price: 105,
      targetMet: true,
      observedAt: "2026-12-04T12:00:00.000Z",
      checkedAt: now.toISOString(),
      candle,
    });
    expect(priceEvidenceSchema.safeParse(evidence).success).toBe(true);
    expect(evidence).not.toHaveProperty("prediction_outcome");
    expect(evidence.source).not.toContain(config.demoKey);
    const url = new URL(f.mock.calls[1]![0] as string);
    expect(url.searchParams.get("token")).toBe("base");
    expect(url.searchParams.get("currency")).toBe("usd");
    expect(url.searchParams.get("aggregate")).toBe("1");
    expect(url.searchParams.get("include_empty_intervals")).toBe("false");
    expect(url.searchParams.get("before_timestamp")).toBe(String(end - 1));
    expect(f.mock.calls[1]![1]?.headers).toEqual({
      "x-cg-demo-api-key": config.demoKey,
    });
    expect(f.mock.calls[1]![1]?.redirect).toBe("error");
  });
  it("selects the highest-reserve matching pool and handles the quote token side", async () => {
    const f = fetcher(
      {
        data: [
          pool(secondPool, "20"),
          pool(poolAddress, "2000", "quote"),
          pool(secondPool, "999999", "base", `solana_${secondPool}`),
        ],
      },
      history([candle], "quote"),
    );
    const evidence = await checkContractPrice(prediction, f, now, config);
    expect(evidence).toMatchObject({
      tokenSide: "quote",
      poolReserveUsd: 2000,
      poolSelection: "highest_reserve_at_check",
    });
    expect(new URL(f.mock.calls[1]![0] as string).searchParams.get("token")).toBe("quote");
  });
  it("pins the previewed pool when rechecking for approval", async () => {
    const pin = { network: "solana" as const, address: poolAddress };
    const f = fetcher({ data: pool() });
    const evidence = await checkContractPrice(prediction, f, now, config, pin);
    expect(f.mock.calls[0]![0]).toBe(
      `https://api.coingecko.com/api/v3/onchain/networks/solana/pools/${poolAddress}`,
    );
    expect(evidence).toMatchObject({
      pool: pin,
      poolSelection: "reviewer_pinned_pool",
    });
    await expect(
      checkContractPrice(prediction, fetcher({ data: pool(secondPool) }), now, config, pin),
    ).rejects.toThrow("No matching");
  });
  it("supports all existing EVM networks without confusing same-address cross-chain tokens", async () => {
    for (const [network, cgNetwork] of Object.entries({
      ethereum: "eth",
      base: "base",
      bsc: "bsc",
      arbitrum: "arbitrum",
      polygon: "polygon_pos",
    })) {
      const address = `0x${"aB".repeat(20)}`;
      const lp = `0x${"cD".repeat(20)}`;
      const p = {
        id: `${cgNetwork}_${lp}`,
        attributes: { address: lp, reserve_in_usd: "5000" },
        relationships: {
          base_token: { data: { id: `${cgNetwork}_${address}` } },
          quote_token: { data: { id: "other" } },
        },
      };
      const f = fetcher({ data: [p] }, history([candle], "base", address));
      const e = await checkContractPrice(
        { ...prediction, market_identity: { network, address } },
        f,
        now,
        { proKey: "pro-fixture" },
      );
      expect(e).toMatchObject({
        identity: { network, address: address.toLowerCase() },
      });
      expect(e.source).toContain(`networks/${cgNetwork}/`);
      expect(e.source).toContain("pro-api.coingecko.com");
      expect(f.mock.calls[0]![1]?.headers).toEqual({
        "x-cg-pro-api-key": "pro-fixture",
      });
      p.id = `other_${lp}`;
      await expect(
        checkContractPrice(
          { ...prediction, market_identity: { network, address } },
          fetcher({ data: [p] }),
          now,
          config,
        ),
      ).rejects.toThrow("No matching");
    }
  });
  it("rejects Solana case mismatches and mismatched historical token metadata", async () => {
    await expect(
      checkContractPrice(
        prediction,
        fetcher({
          data: [pool(poolAddress, "2000", "base", `solana_${mint.toLowerCase()}`)],
        }),
        now,
        config,
      ),
    ).rejects.toThrow("No matching");
    await expect(
      checkContractPrice(
        prediction,
        fetcher(undefined, history([candle], "base", secondPool)),
        now,
        config,
      ),
    ).rejects.toThrow("different token");
  });
  it("never substitutes a nearby, partial, duplicated or zero-trade candle", async () => {
    for (const rows of [
      [],
      [[end - 120, 95, 110, 90, 105, 1000]],
      [[end, 95, 110, 90, 105, 1000]],
      [candle, candle],
    ])
      await expect(
        checkContractPrice(prediction, fetcher(undefined, history(rows)), now, config),
      ).rejects.toThrow("missing or duplicated");
    for (const row of [
      [end - 60, 95, 110, 90, 105, 0],
      [end - 60, 95, 100, 90, 105, 10],
      [end - 60, 80, 110, 90, 105, 10],
    ])
      await expect(
        checkContractPrice(prediction, fetcher(undefined, history([row])), now, config),
      ).rejects.toThrow("inconsistent or has no trading");
  });
  it("uses the latest completed candle before deadline and bearish comparison including equality", async () => {
    const p = {
      ...prediction,
      position: "Bearish",
      target_price: 105,
      expires_at: "2026-12-05T00:00:00Z",
    };
    expect(await checkContractPrice(p, fetcher(), now, config)).toMatchObject({
      mode: "latest_close",
      targetMet: true,
      price: 105,
    });
    expect(
      await checkContractPrice({ ...p, target_price: 104 }, fetcher(), now, config),
    ).toMatchObject({ targetMet: false });
  });
  it("validates inputs and fully contained publication windows before fetching", async () => {
    const f = fetcher();
    for (const p of [
      {
        ...prediction,
        market_identity: { network: "solana", address: "../secret" },
      },
      { ...prediction, target_price: null },
      { ...prediction, position: "Sideways" },
      { ...prediction, created_at: "2026-12-04T11:59:30Z" },
      { ...prediction, created_at: "2027-01-01T00:00:00Z" },
    ])
      await expect(checkContractPrice(p, f, now, config)).rejects.toThrow();
    await expect(checkContractPrice(prediction, f, now, {})).rejects.toThrow("not configured");
    expect(f).not.toHaveBeenCalled();
  });
  it("does not silently send same-ticker contract predictions to Coinbase", async () => {
    const f = fetcher();
    await expect(
      checkPrice(
        {
          ...prediction,
          ticker: "BTC",
          asset_name: "Bitcoin",
          market_identity: {},
        },
        f,
        now,
      ),
    ).rejects.toThrow("original token identity");
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects missing liquidity, invalid provider paths, bad JSON and provider errors safely", async () => {
    for (const p of [pool(poolAddress, null), pool("../../secrets"), pool(poolAddress, "0")])
      await expect(
        checkContractPrice(prediction, fetcher({ data: [p] }), now, config),
      ).rejects.toThrow("No matching");
    for (const status of [429, 500, 302]) {
      const f = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("provider-private-details", { status }));
      await expect(checkContractPrice(prediction, f, now, config)).rejects.toThrow(
        "unavailable or rate-limited",
      );
    }
    const f = vi.fn<typeof fetch>().mockRejectedValue(new Error("https://private?key=secret"));
    await expect(checkContractPrice(prediction, f, now, config)).rejects.toThrow(
      "No outcome was inferred",
    );
  });
});
