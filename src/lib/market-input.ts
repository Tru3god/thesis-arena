import { z } from "zod";
export const tokenIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, "Invalid token ID.");
export const marketPageSchema = z.object({ page: z.number().int().min(0).max(100).default(0) });
export const tokenInputSchema = z.object({ tokenId: tokenIdSchema });
export const chartInputSchema = tokenInputSchema.extend({
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
});
export type TokenIdentity = {
  id: string;
  name: string;
  symbol: string;
  directorySource?: "CoinMarketCap";
  onchain?: import("./onchain-input").OnchainRef;
};
export type TokenQuote = TokenIdentity & {
  stale?: boolean;
  source?: string;
  metricsSource?: string;
  price: number | null;
  marketCap: number | null;
  volume: number | null;
  change24h: number | null;
  rank: number | null;
  updatedAt: string;
  image: string | null;
};
export type PricePoint = { time: number; price: number };
export type PriceHistory = {
  points: PricePoint[];
  source: "CoinGecko" | "CoinMarketCap" | "Kraken" | "Coinbase" | "GeckoTerminal";
  retrievedAt: string;
  stale: boolean;
};
export function sameToken(token: TokenIdentity, asset: string, ticker: string) {
  return (
    token.name.toLowerCase() === asset.trim().toLowerCase() &&
    token.symbol.toUpperCase() === ticker.trim().toUpperCase()
  );
}
export function resolveToken(
  catalog: TokenIdentity[],
  asset: string,
  ticker: string,
  selected: string | null,
) {
  const candidates = catalog.filter(
    (token) => sameToken(token, asset, ticker) && (!selected || token.id === selected),
  );
  return candidates.length === 1 ? candidates[0] : null;
}
export function priceComparison(
  quote: TokenQuote,
  target: number | null,
  position: string,
  now = Date.now(),
) {
  const age = now - Date.parse(quote.updatedAt);
  if (
    !Number.isFinite(age) ||
    age < -60_000 ||
    age > 15 * 60_000 ||
    quote.price === null ||
    quote.price <= 0 ||
    target === null ||
    !Number.isFinite(target) ||
    target <= 0
  )
    return null;
  return {
    gapPercent: ((quote.price - target) / target) * 100,
    meetsTarget: position === "Bullish" ? quote.price >= target : quote.price <= target,
  };
}
