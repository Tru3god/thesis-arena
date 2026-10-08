// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createQuoteFallback } from "./quote-fallback.server";
import type { TokenQuote } from "./market-input";
const now = Date.parse("2026-10-05T01:00:00Z");
const quote: TokenQuote = {
  id: "bitcoin",
  name: "Bitcoin",
  symbol: "btc",
  price: 100,
  marketCap: 1000,
  volume: 500,
  change24h: 2,
  rank: 1,
  image: null,
  updatedAt: new Date(now).toISOString(),
};
const unavailable = async (): Promise<TokenQuote[]> => {
  throw new Error("Primary offline");
};
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe("live quote fallback", () => {
  it("keeps fresh primary quotes and does not fetch backups", async () => {
    const fetcher = vi.fn();
    expect(
      await createQuoteFallback(
        async () => [quote],
        fetcher,
        () => now,
      )(["bitcoin"]),
    ).toEqual([{ ...quote, source: "CoinGecko" }]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("uses exact Kraken pairs, caches requests and leaves unsupported metrics null", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) =>
      response({ error: [], result: { XXBTZUSD: { c: ["123", "5"], v: ["1", "2"], o: "80" } } }),
    );
    const quotes = createQuoteFallback(unavailable, fetcher, () => now);
    const [a, b] = await Promise.all([quotes(["bitcoin"]), quotes(["bitcoin"])]);
    expect(a).toEqual(b);
    expect(a[0]).toMatchObject({
      source: "Kraken",
      price: 123,
      marketCap: null,
      volume: null,
      change24h: null,
    });
    await quotes(["bitcoin"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("pair=XBTUSD");
  });
  it("falls through unavailable CMC and wrong Kraken asset to Coinbase", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("coinmarketcap")) return response({}, 403);
      if (String(url).includes("kraken"))
        return response({ error: [], result: { SOLUSD: { c: ["5"] } } });
      return response({ price: "120", time: new Date(now).toISOString(), volume: "9999" });
    });
    const result = await createQuoteFallback(unavailable, fetcher, () => now, {
      cmcKey: "server-only",
    })(["bitcoin"]);
    expect(result[0]).toMatchObject({ price: 120, source: "Coinbase", volume: null });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("uses validated CMC metrics and provider observation time", async () => {
    const fetcher = vi.fn(async () =>
      response({
        status: { error_code: 0 },
        data: {
          "1": {
            id: 1,
            cmc_rank: 1,
            quote: {
              USD: {
                price: 130,
                market_cap: 1000,
                volume_24h: 20,
                percent_change_24h: -2,
                last_updated: quote.updatedAt,
              },
            },
          },
        },
      }),
    );
    expect(
      (
        await createQuoteFallback(unavailable, fetcher, () => now, { cmcKey: "key" })(["bitcoin"])
      )[0],
    ).toMatchObject({
      source: "CoinMarketCap",
      price: 130,
      marketCap: 1000,
      volume: 20,
      updatedAt: quote.updatedAt,
    });
  });
  it("replaces empty or stale primary results", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request) =>
      response({ error: [], result: { XXBTZUSD: { c: ["150"] } } }),
    );
    for (const rows of [[], [{ ...quote, updatedAt: "2020-01-01T00:00:00Z" }]]) {
      expect(
        (
          await createQuoteFallback(
            async () => rows,
            fetcher,
            () => now,
          )(["bitcoin"])
        )[0]?.source,
      ).toBe("Kraken");
    }
  });
  it("never guesses unsupported assets, drops incorrect primary identities and preserves partial batches", async () => {
    const fetcher = vi.fn();
    const quotes = createQuoteFallback(
      async () => [quote],
      fetcher,
      () => now,
    );
    expect(await quotes(["bitcoin", "unknown-token"])).toHaveLength(1);
    await expect(quotes(["wrapped-bitcoin"])).rejects.toThrow("unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects malformed prices and stale Coinbase snapshots", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("kraken")
        ? response({ error: [], result: { XXBTZUSD: { c: ["NaN"] } } })
        : response({ price: "123", time: "2020-01-01T00:00:00Z" }),
    );
    await expect(createQuoteFallback(unavailable, fetcher, () => now)(["bitcoin"])).rejects.toThrow(
      "unavailable",
    );
  });
  it("honors independent cooldowns and validates input before fetching", async () => {
    const fetcher = vi.fn(async () => response({}, 429));
    const quotes = createQuoteFallback(unavailable, fetcher, () => now);
    await expect(quotes(["bitcoin"])).rejects.toThrow();
    await expect(quotes(["ethereum"])).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(quotes(["../bitcoin"])).rejects.toThrow();
    expect(await quotes([])).toEqual([]);
  });
  it("preserves paginated market browsing", async () => {
    const primary = vi.fn(async () => [quote]);
    await createQuoteFallback(primary)(undefined, 3);
    expect(primary).toHaveBeenCalledWith(undefined, 3);
  });
});
it("provides a limited live market list when the directory provider fails", async () => {
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const pair = new URL(String(url)).searchParams.get("pair");
    const key = pair === "XBTUSD" ? "XXBTZUSD" : pair === "ETHUSD" ? "XETHZUSD" : "SOLUSD";
    return response({ error: [], result: { [key]: { c: ["123"] } } });
  });
  const rows = await createQuoteFallback(unavailable, fetcher, () => now)();
  expect(rows.map((r) => r.id)).toEqual(["bitcoin", "ethereum", "solana"]);
  expect(rows.every((r) => r.source === "Kraken" && r.price === 123 && r.marketCap === null)).toBe(
    true,
  );
});
it("keeps normal market pagination when the primary succeeds", async () => {
  const primary = vi.fn(async () => [quote]);
  const fetcher = vi.fn();
  expect(await createQuoteFallback(primary, fetcher, () => now)(undefined, 2)).toEqual([quote]);
  expect(primary).toHaveBeenCalledWith(undefined, 2);
  expect(fetcher).not.toHaveBeenCalled();
});
it("reports a real error when every market-list provider fails", async () => {
  const fetcher = vi.fn(async () => response({}, 503));
  await expect(createQuoteFallback(unavailable, fetcher, () => now)()).rejects.toThrow(
    "Live markets are unavailable",
  );
});
