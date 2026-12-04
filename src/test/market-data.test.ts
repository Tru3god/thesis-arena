import { usd } from "@/lib/market-display";
import { afterEach, describe, it, expect, vi } from "vitest";
import { createMarketProvider } from "@/lib/market-data.server";
import { resolveToken, priceComparison, type TokenQuote } from "@/lib/market-input";
const time = Date.parse("2026-10-03T12:00:00Z");
const raw = {
  id: "bitcoin",
  name: "Bitcoin",
  symbol: "btc",
  current_price: 100,
  market_cap: null,
  total_volume: 0,
  price_change_percentage_24h: -1,
  market_cap_rank: 1,
  last_updated: new Date(time).toISOString(),
  image: "https://untrusted.example/pixel",
};
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
afterEach(() => vi.restoreAllMocks());
describe("market provider contracts", () => {
  it("never rounds a tiny positive quote into a fabricated zero", () => {
    expect(usd(0.00000000001)).not.toBe("$0.00000000");
    expect(usd(0)).toBe("$0.00");
  });
  it("rejects a quote for a different ID even when symbols are shared", async () => {
    const api = createMarketProvider(
      vi.fn().mockResolvedValue(reply([{ ...raw, id: "another-bitcoin" }])),
    );
    await expect(api.quotes(["bitcoin"])).rejects.toThrow("different token");
  });
  it("bounds uncached requests per minute and resumes after its budget window", async () => {
    let now = time;
    const fetcher = vi.fn().mockImplementation(async () => reply([raw]));
    const api = createMarketProvider(fetcher, () => now);
    for (let page = 0; page < 20; page += 1) await api.quotes(undefined, page);
    await expect(api.quotes(undefined, 21)).rejects.toThrow("request limit");
    expect(fetcher).toHaveBeenCalledTimes(20);
    now += 61_000;
    await api.quotes(undefined, 21);
    expect(fetcher).toHaveBeenCalledTimes(21);
  });
  it("uses server-only headers and preserves absent metrics and actual zeroes", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply([raw]));
    const api = createMarketProvider(fetcher, () => time, { demoKey: "server-secret" });
    const result = await api.quotes(["bitcoin"]);
    expect(result[0]).toMatchObject({
      price: 100,
      marketCap: null,
      volume: 0,
      change24h: -1,
      image: null,
    });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toContain("https://api.coingecko.com/api/v3/coins/markets");
    expect(String(url)).not.toContain("server-secret");
    expect(init.headers["x-cg-demo-api-key"]).toBe("server-secret");
    expect(JSON.stringify(result)).not.toContain("server-secret");
  });
  it("deduplicates in-flight calls and expires the bounded quote cache", async () => {
    let now = time;
    const fetcher = vi.fn().mockImplementation(async () => reply([raw]));
    const api = createMarketProvider(fetcher, () => now);
    await Promise.all([api.quotes(["bitcoin"]), api.quotes(["bitcoin"])]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await api.quotes(["bitcoin"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 61_000;
    await api.quotes(["bitcoin"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("retains a labelled listing during an outage without reusing it for exact quotes, then expires and recovers", async () => {
    let now = time;
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply([raw]))
      .mockImplementation(async () => reply({}, 429));
    const api = createMarketProvider(fetcher, () => now, { demoKey: "never-log-this" });
    const original = await api.quotes();
    now += 61_000;
    const retained = await api.quotes();
    expect(retained).toEqual(original.map((coin) => ({ ...coin, stale: true })));
    expect(retained[0]?.updatedAt).toBe(raw.last_updated);
    await expect(api.quotes(["bitcoin"])).rejects.toThrow("retry in a minute");
    expect(JSON.stringify(log.mock.calls)).not.toContain("never-log-this");
    expect(log).toHaveBeenCalledWith(
      "[market-directory]",
      expect.objectContaining({ kind: "rate_limit", status: 429, credentialMode: "demo" }),
    );
    now += 15 * 60_000;
    await expect(api.quotes()).rejects.toThrow("retry in a minute");
    now += 61_000;
    fetcher.mockImplementation(async () =>
      reply([{ ...raw, last_updated: new Date(now).toISOString(), current_price: 101 }]),
    );
    expect((await api.quotes())[0]).toMatchObject({
      price: 101,
      updatedAt: new Date(now).toISOString(),
    });
    expect((await api.quotes())[0]?.stale).toBeUndefined();
  });
  it("does not extend the retained listing age on one-minute cache hits or borrow another page", async () => {
    let now = time;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply([raw]))
      .mockRejectedValue(new Error("offline"));
    const api = createMarketProvider(fetcher, () => now);
    await api.quotes(undefined, 0);
    now += 59_000;
    await api.quotes(undefined, 0);
    await expect(api.quotes(undefined, 1)).rejects.toThrow("unavailable");
    now = time + 15 * 60_000 + 1;
    await expect(api.quotes(undefined, 0)).rejects.toThrow("unavailable");
  });
  it("backs off rate limits rather than inventing prices", async () => {
    let now = time;
    const fetcher = vi.fn().mockResolvedValue(reply({}, 429));
    const api = createMarketProvider(fetcher, () => now);
    await expect(api.quotes(["bitcoin"])).rejects.toThrow("retry in a minute");
    await expect(api.quotes(["ethereum"])).rejects.toThrow("retry in a minute");
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 61_000;
    await expect(api.quotes(["ethereum"])).rejects.toThrow("retry in a minute");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects malformed quotes, provider errors and arbitrary paths", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply([{ ...raw, current_price: "100" }]));
    const api = createMarketProvider(fetcher, () => time);
    await expect(api.quotes(["bitcoin"])).rejects.toThrow("incomplete data");
    await expect(api.chart("../../secrets", 1)).rejects.toThrow();
    await expect(api.quotes(Array(51).fill("bitcoin"))).rejects.toThrow("50");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const broken = createMarketProvider(vi.fn().mockRejectedValue(new Error("internal-secret")));
    await expect(broken.catalog()).rejects.toThrow("Market data is unavailable");
  });
  it("sorts actual chart points, deduplicates timestamps and excludes future samples", async () => {
    const api = createMarketProvider(
      vi.fn().mockResolvedValue(
        reply({
          prices: [
            [time - 1000, 2],
            [time - 2000, 1],
            [time - 1000, 3],
            [time + 120_000, 7],
          ],
        }),
      ),
      () => time,
    );
    expect(await api.chart("bitcoin", 7)).toEqual([
      { time: time - 2000, price: 1 },
      { time: time - 1000, price: 3 },
    ]);
  });
  it("recovers chart timeouts and server failures with one bounded retry", async () => {
    for (const failure of [new Error("timeout"), reply({}, 503)]) {
      const fetcher = vi.fn();
      if (failure instanceof Error) fetcher.mockRejectedValueOnce(failure);
      else fetcher.mockResolvedValueOnce(failure);
      fetcher.mockResolvedValueOnce(reply({ prices: [[time - 1000, 42]] }));
      const api = createMarketProvider(fetcher, () => time);
      const results = await Promise.all([api.chart("bitcoin", 30), api.chart("bitcoin", 30)]);
      expect(results[0]).toEqual([{ time: time - 1000, price: 42 }]);
      expect(results[1]).toEqual(results[0]);
      expect(fetcher).toHaveBeenCalledTimes(2);
      await api.chart("bitcoin", 30);
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  });
  it("does not cache invalid chart responses and lets a manual retry recover", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply({ prices: [[time, "broken"]] }))
      .mockResolvedValueOnce(reply({ prices: [[time, 42]] }));
    const api = createMarketProvider(fetcher, () => time);
    await expect(api.chart("bitcoin", 7)).rejects.toThrow("Price history is unavailable");
    expect(await api.chart("bitcoin", 7)).toEqual([{ time, price: 42 }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("retries interrupted chart response bodies without caching them", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("interrupted");
        },
      })
      .mockResolvedValueOnce(reply({ prices: [[time, 42]] }));
    expect(await createMarketProvider(fetcher, () => time).chart("bitcoin", 90)).toEqual([
      { time, price: 42 },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("stops after two chart failures and does not retry rate limits or auth errors", async () => {
    for (const status of [503, 429, 401]) {
      const fetcher = vi.fn().mockImplementation(async () => reply({}, status));
      const api = createMarketProvider(fetcher, () => time);
      await expect(api.chart("bitcoin", 30)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(status === 503 ? 2 : 1);
      if (status === 429) {
        await expect(api.chart("bitcoin", 7)).rejects.toThrow("retry in a minute");
        expect(fetcher).toHaveBeenCalledTimes(1);
      }
    }
  });
  it("charges chart retries against the shared request budget", async () => {
    const fetcher = vi.fn().mockImplementation(async () => reply({}, 503));
    const api = createMarketProvider(fetcher, () => time);
    for (let i = 0; i < 10; i++) await expect(api.chart(`token-${i}`, 7)).rejects.toThrow();
    await expect(api.chart("bitcoin", 7)).rejects.toThrow("request limit");
    expect(fetcher).toHaveBeenCalledTimes(20);
  });
  it("resolves exact identities and declines ambiguous tickers or mismatched selections", () => {
    const bitcoin = { id: "bitcoin", name: "Bitcoin", symbol: "btc" };
    const duplicate = { ...bitcoin, id: "another-bitcoin" };
    expect(resolveToken([bitcoin, duplicate], "Bitcoin", "BTC", null)).toBeNull();
    expect(resolveToken([bitcoin, duplicate], "Bitcoin", "BTC", "bitcoin")).toEqual(bitcoin);
    expect(resolveToken([bitcoin], "Something Else", "BTC", null)).toBeNull();
    expect(resolveToken([bitcoin], "Bitcoin", "ETH", "bitcoin")).toBeNull();
  });
  it("only compares fresh quotes with numeric positive targets; never returns an outcome", () => {
    const quote: TokenQuote = {
      id: "bitcoin",
      name: "Bitcoin",
      symbol: "btc",
      price: 100,
      marketCap: null,
      volume: 0,
      change24h: null,
      rank: 1,
      updatedAt: new Date(time).toISOString(),
      image: null,
    };
    expect(priceComparison(quote, 90, "Bullish", time)).toMatchObject({ meetsTarget: true });
    expect(priceComparison(quote, 90, "Bearish", time)).toMatchObject({ meetsTarget: false });
    expect(priceComparison(quote, null, "Bullish", time)).toBeNull();
    expect(priceComparison(quote, 0, "Bullish", time)).toBeNull();
    expect(priceComparison({ ...quote, price: null }, 90, "Bullish", time)).toBeNull();
    expect(priceComparison(quote, 90, "Bullish", time + 901_000)).toBeNull();
    expect(priceComparison(quote, 90, "Bullish", time - 61_000)).toBeNull();
    expect(priceComparison(quote, 90, "Bullish", time)).not.toHaveProperty("outcome");
  });
});
