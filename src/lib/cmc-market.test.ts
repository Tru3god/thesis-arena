// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createCmcMarket, cmcTokenId, cmcNumericId } from "./cmc-market.server";
const now = Date.parse("2026-10-09T00:00:00Z");
const asset = {
  id: 29210,
  name: "Jupiter",
  symbol: "JUP",
  cmc_rank: 50,
  quote: {
    USD: {
      price: 1,
      market_cap: 1000,
      volume_24h: 100,
      percent_change_24h: 2,
      last_updated: new Date(now).toISOString(),
    },
  },
};
const response = (data: unknown) => Response.json({ status: { error_code: 0 }, data });
it("uses explicit provider IDs without equating provider slugs or symbols", () => {
  expect(cmcTokenId(1)).toBe("bitcoin");
  expect(cmcTokenId(29210)).toBe("cmc-29210");
  expect(cmcNumericId("cmc-29210")).toBe(29210);
  expect(cmcNumericId("jupiter")).toBeUndefined();
  expect(cmcNumericId("cmc-0")).toBeUndefined();
  expect(cmcNumericId("cmc-9007199254740993")).toBeUndefined();
});
it("loads ranked market pages beyond the three native assets and coalesces requests", async () => {
  const fetcher = vi.fn(async (_url: URL | RequestInfo) => response([asset]));
  const api = createCmcMarket("fixture-key", fetcher, () => now);
  const [a, b] = await Promise.all([api.listings(1), api.listings(1)]);
  expect(a).toEqual(b);
  expect(a[0]).toMatchObject({ id: "cmc-29210", source: "CoinMarketCap", marketCap: 1000 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const url = fetcher.mock.calls[0]![0] as URL;
  expect(url.searchParams.get("start")).toBe("51");
  expect(url.searchParams.get("limit")).toBe("50");
  expect(String(url)).not.toContain("fixture-key");
});
it("paginates the token directory rather than silently limiting it to the first map page", async () => {
  const first = Array.from({ length: 5000 }, (_, i) => ({
    id: i + 1,
    name: `Asset ${i}`,
    symbol: `A${i}`,
  }));
  const fetcher = vi.fn(async (url: URL | RequestInfo) =>
    new URL(String(url)).searchParams.get("start") === "1" ? response(first) : response([asset]),
  );
  const rows = await createCmcMarket("fixture", fetcher, () => now).catalog();
  expect(rows).toHaveLength(5001);
  expect(rows.at(-1)?.id).toBe("cmc-29210");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("loads detail and watchlist quotes using exact numeric IDs", async () => {
  const fetcher = vi.fn(async (_url: URL | RequestInfo) => response({ "29210": asset }));
  const rows = await createCmcMarket("fixture", fetcher, () => now).quotes(["cmc-29210"]);
  expect(rows[0]?.name).toBe("Jupiter");
  expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("id")).toBe("29210");
});
it("rejects wrong-asset quote responses", async () => {
  const api = createCmcMarket(
    "fixture",
    vi.fn(async () => response({ "29210": { ...asset, id: 99 } })),
    () => now,
  );
  await expect(api.quotes(["cmc-29210"])).rejects.toThrow("different token");
});
it("keeps unknown financial metrics null", async () => {
  const api = createCmcMarket(
    "fixture",
    vi.fn(async () =>
      response([
        { ...asset, quote: { USD: { ...asset.quote.USD, market_cap: null, volume_24h: null } } },
      ]),
    ),
    () => now,
  );
  expect((await api.listings(0))[0]).toMatchObject({ marketCap: null, volume: null });
});
it("sanitizes provider failures and backs off after rate limiting", async () => {
  const fetcher = vi.fn(async () => new Response("fixture-secret", { status: 429 }));
  const api = createCmcMarket("fixture-secret", fetcher, () => now);
  await expect(api.listings(0)).rejects.toThrow("provider access and quota");
  await expect(api.listings(1)).rejects.toThrow("busy");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("does not interpret error envelopes as empty market lists", async () => {
  const api = createCmcMarket(
    "fixture",
    vi.fn(async () => Response.json({ status: { error_code: 1006 }, data: [] })),
    () => now,
  );
  await expect(api.listings(0)).rejects.toThrow("unavailable");
});
it("resolves exact CMC metadata to a validated Solana contract", async () => {
  const mint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  const api = createCmcMarket(
    "fixture",
    vi.fn(async () =>
      response({ "29210": { id: 29210, platform: { slug: "solana", token_address: mint } } }),
    ),
    () => now,
  );
  expect(await api.contract("cmc-29210")).toEqual({ network: "solana", address: mint });
});
it("rejects wrong metadata IDs rather than trusting a symbol match", async () => {
  const api = createCmcMarket(
    "fixture",
    vi.fn(async () => response({ "29210": { id: 99, platform: null } })),
    () => now,
  );
  await expect(api.contract("cmc-29210")).rejects.toThrow("exact token contract");
});
it("rejects unsupported chains and malformed contracts", async () => {
  for (const platform of [
    { slug: "unknown", token_address: "0x" + "a".repeat(40) },
    { slug: "solana", token_address: "https://evil.test" },
  ]) {
    const api = createCmcMarket(
      "fixture",
      vi.fn(async () => response({ "29210": { id: 29210, platform } })),
      () => now,
    );
    await expect(api.contract("cmc-29210")).rejects.toThrow();
  }
});
