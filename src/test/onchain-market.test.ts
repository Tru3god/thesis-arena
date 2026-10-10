// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { createOnchainProvider } from "@/lib/onchain-market.server";
import { onchainSchema, performance } from "@/lib/onchain-input";
import { signBaseline, verifyBaseline } from "@/lib/market-baseline.server";
const mint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const ref = { network: "solana" as const, address: mint };
const now = Date.now();
const pair = {
  chainId: "solana",
  pairAddress: mint,
  baseToken: { address: mint, name: "Jupiter", symbol: "JUP" },
  priceUsd: "1",
  marketCap: null,
  fdv: 999,
  volume: { h24: 20 },
  liquidity: { usd: 100 },
};
describe("onchain identity and providers", () => {
  it("rejects invalid contracts and preserves case-sensitive Solana mints", () => {
    expect(onchainSchema.parse(ref)).toEqual(ref);
    expect(onchainSchema.safeParse({ ...ref, address: "https://evil.test" }).success).toBe(false);
    expect(onchainSchema.parse({ network: "base", address: "0x" + "A".repeat(40) }).address).toBe(
      "0x" + "a".repeat(40),
    );
  });
  it("selects the exact base token on its chain and never substitutes FDV for market cap", async () => {
    const fetcher = vi.fn(async () =>
      Response.json([{ ...pair, chainId: "ethereum", priceUsd: "999" }, pair]),
    );
    const api = createOnchainProvider(fetcher, () => now);
    const q = await api.snapshot(ref);
    expect(q.price).toBe(1);
    expect(q.marketCap).toBeNull();
    expect(q.volume).toBe(20);
    await api.snapshot(ref);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("uses Jupiter price while retaining explicitly attributed DexScreener metrics", async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
      url.includes("dexscreener")
        ? Response.json([pair])
        : (expect(init?.headers).toEqual({ "x-api-key": "secret" }),
          Response.json({ [mint]: { usdPrice: 2 } })),
    );
    const q = await createOnchainProvider(fetcher as typeof fetch, () => now, "secret").snapshot(
      ref,
    );
    expect(q.price).toBe(2);
    expect(q.source).toBe("Jupiter");
    expect(q.metricsSource).toBe("DexScreener");
    expect(q.volume).toBe(20);
  });
  it("falls back to an exact GeckoTerminal token snapshot without replacing market cap with FDV", async () => {
    const fetcher = vi.fn(async (url: string) =>
      url.includes("dexscreener")
        ? new Response("unavailable", { status: 503 })
        : Response.json({
            data: {
              id: `solana_${mint}`,
              attributes: {
                address: mint,
                name: "Jupiter",
                symbol: "JUP",
                price_usd: "2",
                market_cap_usd: null,
                fdv_usd: "999",
                volume_usd: { h24: "30" },
              },
            },
          }),
    );
    const quote = await createOnchainProvider(fetcher as typeof fetch, () => now).snapshot(ref);
    expect(quote.source).toBe("GeckoTerminal");
    expect(quote.price).toBe(2);
    expect(quote.marketCap).toBeNull();
    expect(quote.volume).toBe(30);
  });
  it("does not guess a similarly named token after provider failure", async () => {
    const api = createOnchainProvider(
      vi.fn(async () =>
        Response.json([
          {
            ...pair,
            baseToken: {
              ...pair.baseToken,
              address: "So11111111111111111111111111111111111111112",
            },
          },
        ]),
      ),
      () => now,
    );
    await expect(api.snapshot(ref)).rejects.toThrow("No verified");
  });
  it("uses the matching quote side, completed closes, and marks cached candles stale on outage", async () => {
    let outage = false;
    let clock = now;
    const fetcher = vi.fn(async (url: string) => {
      if (outage) throw new Error("offline");
      if (url.endsWith("/pools"))
        return Response.json({
          data: [
            {
              attributes: { address: mint, reserve_in_usd: "100" },
              relationships: {
                base_token: { data: { id: "solana_other" } },
                quote_token: { data: { id: `solana_${mint}` } },
              },
            },
          ],
        });
      expect(url).toContain("token=quote");
      expect(url).toContain("currency=usd");
      return Response.json({
        data: {
          attributes: {
            ohlcv_list: [
              [Math.floor(now / 1000) - 10800, 1, 2, 1, 1.5, 20],
              [Math.floor(now / 1000) - 7200, 1, 3, 1, 2, 30],
              [Math.floor(now / 1000), 1, 4, 1, 99, 30],
            ],
          },
        },
      });
    });
    const api = createOnchainProvider(fetcher as typeof fetch, () => clock);
    const history = await api.chart(ref, 1);
    expect(history.points.map((p) => p.price)).toEqual([1.5, 2]);
    clock += 300001;
    outage = true;
    expect((await api.chart(ref, 1)).stale).toBe(true);
  });
  it("de-duplicates discovery across pools by contract rather than ticker", async () => {
    const api = createOnchainProvider(
      vi.fn(async () =>
        Response.json({
          pairs: [
            pair,
            pair,
            {
              ...pair,
              baseToken: {
                ...pair.baseToken,
                address: "So11111111111111111111111111111111111111112",
              },
            },
          ],
        }),
      ),
      () => now,
    );
    expect((await api.search("JUP")).length).toBe(2);
  });
});
describe("trusted publication baselines", () => {
  const id = "11111111-1111-4111-8111-111111111111",
    author = "22222222-2222-4222-8222-222222222222",
    secret = "s".repeat(32);
  const q = {
    id: `solana:${mint}`,
    name: "Jupiter",
    symbol: "JUP",
    price: 1,
    marketCap: null,
    volume: null,
    change24h: null,
    rank: null,
    image: null,
    updatedAt: new Date(now).toISOString(),
    source: "DexScreener",
  };
  const row = { id, author_id: author, created_at: q.updatedAt };
  it("accepts a genuine snapshot and rejects altered prices, author, identity and timestamps", () => {
    const signed = signBaseline(id, author, q, secret)!;
    expect(verifyBaseline(signed, row, q.id, secret)?.price).toBe(1);
    expect(verifyBaseline({ ...signed, price: 100 }, row, q.id, secret)).toBeNull();
    expect(verifyBaseline(signed, { ...row, author_id: id }, q.id, secret)).toBeNull();
    expect(verifyBaseline(signed, row, "bitcoin", secret)).toBeNull();
    expect(
      verifyBaseline(
        signed,
        { ...row, created_at: new Date(now + 600000).toISOString() },
        q.id,
        secret,
      ),
    ).toBeNull();
  });
  it("requires a configured signing secret and a fresh publication quote", () => {
    expect(signBaseline(id, author, q, "")).toBeNull();
    expect(
      signBaseline(id, author, { ...q, updatedAt: "2020-01-01T00:00:00Z" }, secret),
    ).toBeNull();
  });
  it("calculates bullish/bearish progress without assigning outcomes", () => {
    expect(performance(1, 2, 3, "Bullish")).toEqual({
      change: 100,
      directional: 100,
      progress: 50,
    });
    expect(performance(2, 1, 0.5, "Bearish")?.directional).toBe(50);
    expect(performance(1, 2, 0.5, "Bullish")?.progress).toBeNull();
    expect(performance(0, 2, 3, "Bullish")).toBeNull();
  });
});

describe("edge-compatible market requests", () => {
  it("searches with manual redirects on edge runtimes", async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.redirect !== "manual") throw new Error("Invalid redirect value");
      return Response.json({ pairs: [pair] });
    });
    const results = await createOnchainProvider(fetcher as typeof fetch).search("JUP");
    expect(results).toHaveLength(1);
    expect(results[0]!.onchain).toEqual(ref);
  });
  it("rejects redirects without following them or reading their body", async () => {
    const response = new Response(null, {
      status: 302,
      headers: { Location: "https://untrusted.test" },
    });
    const body = vi.spyOn(response, "json");
    const fetcher = vi.fn(async () => response);
    await expect(createOnchainProvider(fetcher).search("JUP")).rejects.toThrow(
      "Market provider unavailable",
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(body).not.toHaveBeenCalled();
  });
});
