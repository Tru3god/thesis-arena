// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => ({}) }));
import { unifiedMarketProvider } from "./market-data.server";
import { readTokenDetail } from "./token-detail.server";
const row = {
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
      last_updated: new Date().toISOString(),
    },
  },
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("uses CoinMarketCap for full market listings and clickable token detail when CoinGecko fails", async () => {
  vi.stubEnv("COINMARKETCAP_API_KEY", "integration-fixture");
  const fetcher = vi.fn(async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    if (url.hostname.includes("coingecko")) return new Response("offline", { status: 503 });
    const data = url.pathname.includes("quotes/latest") ? { "29210": row } : [row];
    return Response.json({ status: { error_code: 0 }, data });
  });
  vi.stubGlobal("fetch", fetcher);
  const rows = await unifiedMarketProvider.quotes(undefined, 1);
  expect(rows[0]).toMatchObject({ id: "cmc-29210", source: "CoinMarketCap" });
  const detail = await readTokenDetail(unifiedMarketProvider, "cmc-29210");
  expect(detail?.token.name).toBe("Jupiter");
  expect(detail?.quote?.price).toBe(1);
  expect(
    fetcher.mock.calls.some(([url]) => new URL(String(url)).searchParams.get("start") === "51"),
  ).toBe(true);
});
