import { describe, expect, it, vi } from "vitest";
import { createChartFallback, parseCmcIds } from "@/lib/chart-fallback.server";
import { readTokenDetail, readThesisPrices } from "@/lib/token-detail.server";
const now = Date.parse("2026-10-05T00:00:00Z"),
  day = 86_400_000;
const points = (days = 7, price = 100) => [
  { time: now - days * day + 60000, price },
  { time: now - 60000, price: price + 1 },
];
const response = (data: unknown, status = 200) => Response.json(data, { status });
function kraken(days = 7, key = "XXBTZUSD") {
  const interval = days === 1 ? 300 : days === 7 ? 900 : days === 30 ? 14400 : 86400;
  const row = (end: number) => [end / 1000 - interval, "100", "102", "99", "101", "101", "1", 1];
  return {
    error: [],
    result: {
      [key]: [
        row(now - days * day + interval * 1000),
        row(now - interval * 1000),
        row(now + interval * 1000),
      ],
      last: now / 1000,
    },
  };
}
function coinbase(days = 7) {
  const interval = days === 1 ? 300 : days === 7 ? 3600 : days === 30 ? 21600 : 86400;
  return [now - days * day + interval * 1000, now - interval * 1000, now + interval * 1000].map(
    (end) => [end / 1000 - interval, 99, 102, 100, 101, 1],
  );
}
function cmc(id = 1, days = 7) {
  return {
    status: { error_code: 0 },
    data: [
      {
        id,
        quotes: points(days).map((p) => ({
          timestamp: new Date(p.time).toISOString(),
          quote: { USD: { price: p.price } },
        })),
      },
    ],
  };
}
describe("independent chart providers", () => {
  it("prefers CoinGecko, deduplicates concurrent calls and uses its fresh cache", async () => {
    const primary = vi.fn().mockResolvedValue(points()),
      fetcher = vi.fn();
    const api = createChartFallback(primary, fetcher, () => now);
    const [a, b] = await Promise.all([api.chart("bitcoin", 7), api.chart("bitcoin", 7)]);
    expect(a).toEqual(b);
    expect(a.source).toBe("CoinGecko");
    expect(a.stale).toBe(false);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
    await api.chart("bitcoin", 7);
    expect(primary).toHaveBeenCalledTimes(1);
  });
  it("falls through to CMC using stable IDs and keeps keys server-side", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(cmc()));
    const api = createChartFallback(
      vi.fn().mockRejectedValue(new Error("outage")),
      fetcher,
      () => now,
      { cmcKey: "secret-key" },
    );
    const result = await api.chart("bitcoin", 7);
    expect(result.source).toBe("CoinMarketCap");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toContain("id=1");
    expect(String(url)).not.toContain("secret-key");
    expect(init.headers["X-CMC_PRO_API_KEY"]).toBe("secret-key");
    expect(init.redirect).toBe("manual");
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });
  it.each([1, 7, 30, 90] as const)(
    "loads %i-day Kraken history without CMC credentials",
    async (days) => {
      const fetcher = vi.fn().mockResolvedValue(response(kraken(days)));
      const result = await createChartFallback(
        vi.fn().mockRejectedValue(new Error("outage")),
        fetcher,
        () => now,
      ).chart("bitcoin", days);
      expect(result.source).toBe("Kraken");
      expect(result.points).toHaveLength(2);
      expect(result.points.every((p) => p.time <= now)).toBe(true);
      expect(String(fetcher.mock.calls[0]![0])).toContain("pair=XBTUSD");
    },
  );
  it.each([1, 7, 30, 90] as const)(
    "uses Coinbase for %i days after Kraken fails with a bounded candle count",
    async (days) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(response({}, 500))
        .mockResolvedValueOnce(response(coinbase(days)));
      const result = await createChartFallback(
        vi.fn().mockRejectedValue(new Error("outage")),
        fetcher,
        () => now,
      ).chart("bitcoin", days);
      expect(result.source).toBe("Coinbase");
      expect(result.points).toHaveLength(2);
      const url = fetcher.mock.calls[1]![0] as URL;
      expect(url.pathname).toBe("/products/BTC-USD/candles");
      expect((days * 86400) / Number(url.searchParams.get("granularity"))).toBeLessThan(300);
    },
  );
  it("skips wrong assets, malformed payloads and empty histories instead of blending data", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(cmc(999)))
      .mockResolvedValueOnce(response(kraken(7, "WRONGUSD")))
      .mockResolvedValueOnce(response(coinbase()));
    const result = await createChartFallback(vi.fn().mockResolvedValue([]), fetcher, () => now, {
      cmcKey: "secret",
    }).chart("bitcoin", 7);
    expect(result.source).toBe("Coinbase");
    expect(result.points.every((p) => p.price === 101)).toBe(true);
  });
  it("uses only matching cached periods, labels outages as stale and expires snapshots after a day", async () => {
    let clock = now;
    const primary = vi.fn().mockResolvedValueOnce(points()).mockRejectedValue(new Error("outage"));
    const fetcher = vi.fn().mockImplementation(async () => response({}, 500));
    const api = createChartFallback(primary, fetcher, () => clock);
    const original = await api.chart("bitcoin", 7);
    clock += 301000;
    const cached = await api.chart("bitcoin", 7);
    expect(cached.stale).toBe(true);
    expect(cached.retrievedAt).toBe(original.retrievedAt);
    expect(cached.points).toEqual(original.points);
    await expect(api.chart("bitcoin", 30)).rejects.toThrow("all supported providers");
    clock += day;
    await expect(api.chart("bitcoin", 7)).rejects.toThrow("all supported providers");
  });
  it("backs off provider-specific rate limits without disabling other providers", async () => {
    let clock = now;
    const fetcher = vi
      .fn()
      .mockImplementation(async (url) =>
        String(url).includes("coinmarketcap") ? response({}, 429) : response(kraken()),
      );
    const api = createChartFallback(
      vi.fn().mockRejectedValue(new Error("outage")),
      fetcher,
      () => clock,
      { cmcKey: "secret" },
    );
    expect((await api.chart("bitcoin", 7)).source).toBe("Kraken");
    clock += 16000;
    await expect(api.chart("ethereum", 7)).rejects.toThrow(); // Bitcoin payload must not impersonate Ethereum.
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).includes("coinmarketcap")),
    ).toHaveLength(1);
  });
  it("never guesses backup identities for unknown, wrapped or prototype-named tokens", async () => {
    for (const id of ["another-bitcoin", "wrapped-bitcoin", "constructor"]) {
      const fetcher = vi.fn();
      const api = createChartFallback(
        vi.fn().mockRejectedValue(new Error("outage")),
        fetcher,
        () => now,
      );
      await expect(api.chart(id, 7)).rejects.toThrow("all supported providers");
      expect(fetcher).not.toHaveBeenCalled();
    }
  });
  it("allows a verified server mapping to extend CMC coverage", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(cmc(999)));
    const api = createChartFallback(
      vi.fn().mockRejectedValue(new Error("outage")),
      fetcher,
      () => now,
      { cmcKey: "secret", cmcIds: { "verified-asset": 999 } },
    );
    expect((await api.chart("verified-asset", 7)).source).toBe("CoinMarketCap");
    expect(parseCmcIds('{"bitcoin":1}')).toEqual({ bitcoin: 1 });
    expect(parseCmcIds('{"bitcoin":"1"}')).toEqual({});
  });
  it("accepts real partial CoinGecko history for newly listed tokens without fabricating older samples", async () => {
    const actual = points(1);
    expect(
      (
        await createChartFallback(vi.fn().mockResolvedValue(actual), vi.fn(), () => now).chart(
          "new-token",
          7,
        )
      ).points,
    ).toEqual(actual);
  });
  it("limits backup request volume independently of primary failures", async () => {
    const cmcIds = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`asset-${i}`, i + 1]));
    const fetcher = vi
      .fn()
      .mockImplementation(async (url) =>
        response(cmc(Number(new URL(String(url)).searchParams.get("id")))),
      );
    const api = createChartFallback(
      vi.fn().mockRejectedValue(new Error("outage")),
      fetcher,
      () => now,
      { cmcKey: "secret", cmcIds },
    );
    for (let i = 0; i < 20; i++)
      expect((await api.chart(`asset-${i}`, 7)).source).toBe("CoinMarketCap");
    await expect(api.chart("asset-20", 7)).rejects.toThrow("all supported providers");
    expect(fetcher).toHaveBeenCalledTimes(20);
  });
  it("caps concurrent distinct chart chains without blocking same-key deduplication", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const primary = vi.fn().mockImplementation(async () => {
      await gate;
      return points();
    });
    const api = createChartFallback(primary, vi.fn(), () => now);
    const active = Array.from({ length: 12 }, (_, i) => api.chart(`asset-${i}`, 7));
    await expect(api.chart("extra-asset", 7)).rejects.toThrow("busy");
    const duplicate = api.chart("asset-0", 7);
    release();
    await Promise.all([...active, duplicate]);
    expect(primary).toHaveBeenCalledTimes(12);
  });
  it("does not let an unsupported asset disable other CoinGecko charts", async () => {
    const primary = vi
      .fn()
      .mockRejectedValueOnce(new Error("unknown asset"))
      .mockResolvedValue(points());
    const api = createChartFallback(primary, vi.fn(), () => now);
    await expect(api.chart("unknown-asset", 7)).rejects.toThrow();
    expect((await api.chart("bitcoin", 7)).source).toBe("CoinGecko");
  });
  it("bounds all-failed calls, rejects invalid routes and keeps errors free of credentials", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("secret"));
    const api = createChartFallback(
      vi.fn().mockRejectedValue(new Error("secret")),
      fetcher,
      () => now,
      { cmcKey: "secret" },
    );
    await expect(api.chart("../../secrets", 7)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(api.chart("bitcoin", 7)).rejects.toThrow("all supported providers");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
describe("token identity and quote isolation", () => {
  it("keeps known-token charts reachable during directory and quote outages", async () => {
    const api = {
      catalog: vi.fn().mockRejectedValue(new Error("outage")),
      quotes: vi.fn().mockRejectedValue(new Error("outage")),
    };
    const result = await readTokenDetail(api, "bitcoin");
    expect(result?.token).toEqual({ id: "bitcoin", name: "Bitcoin", symbol: "btc" });
    expect(result?.quote).toBeNull();
    expect(result?.quoteError).toContain("backup providers");
    await expect(readTokenDetail(api, "unknown-token")).rejects.toThrow("directory");
    await expect(readTokenDetail(api, "constructor")).rejects.toThrow("directory");
  });
  it("preserves immutable thesis identity and keeps its chart available without quote comparisons", async () => {
    const api = {
      catalog: vi.fn().mockRejectedValue(new Error("outage")),
      quotes: vi.fn().mockRejectedValue(new Error("outage")),
    };
    const row = { asset: "Bitcoin", ticker: "BTC", market_token_id: "bitcoin" };
    expect((await readThesisPrices(api, row)).token?.id).toBe("bitcoin");
    expect((await readThesisPrices(api, row)).quote).toBeNull();
    expect((await readThesisPrices(api, { ...row, asset: "Another Bitcoin" })).token).toBeNull();
    await expect(readThesisPrices(api, { ...row, market_token_id: null })).rejects.toThrow(
      "directory",
    );
  });
  it("preserves not-found and no-current-quote cases", async () => {
    const api = {
      catalog: vi.fn().mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]),
      quotes: vi.fn().mockResolvedValue([]),
    };
    expect(await readTokenDetail(api, "unknown-token")).toBeNull();
    expect((await readTokenDetail(api, "bitcoin"))?.quoteError).toBeNull();
  });
});
it("uses a namespaced CoinMarketCap token ID for historical requests", async () => {
  const fetcher = vi.fn(async (input: URL | RequestInfo) => {
    expect(new URL(String(input)).searchParams.get("id")).toBe("29210");
    return response(cmc(29210));
  });
  const api = createChartFallback(
    async () => {
      throw new Error("primary unavailable");
    },
    fetcher,
    () => now,
    { cmcKey: "fixture-key" },
  );
  const result = await api.chart("cmc-29210", 7);
  expect(result.source).toBe("CoinMarketCap");
  expect(result.points).toHaveLength(2);
});
