import { z } from "zod";
import { marketKey, onchainSchema, type OnchainRef } from "./onchain-input";
import type { PriceHistory, TokenQuote } from "./market-input";
const numeric = z.union([z.number(), z.string()]).transform(Number).refine(Number.isFinite);
const optionalNumber = numeric.nullish();
const pairSchema = z.object({
  chainId: z.string(),
  pairAddress: z.string(),
  baseToken: z.object({ address: z.string(), name: z.string(), symbol: z.string() }),
  priceUsd: optionalNumber,
  marketCap: optionalNumber,
  volume: z.object({ h24: optionalNumber }).nullish(),
  priceChange: z.object({ h24: optionalNumber }).nullish(),
  liquidity: z.object({ usd: optionalNumber }).nullish(),
});
const chains = {
  solana: "solana",
  ethereum: "eth",
  base: "base",
  bsc: "bsc",
  arbitrum: "arbitrum",
  polygon: "polygon_pos",
};
export function createOnchainProvider(fetcher = fetch, clock = Date.now, jupiterKey?: string) {
  const cache = new Map<string, { until: number; value: unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  const budgets = new Map<string, { start: number; count: number; blocked: number }>();
  async function request(url: string, headers: Record<string, string> = {}) {
    const host = new URL(url).host;
    let budget = budgets.get(host);
    if (!budget || clock() - budget.start >= 60_000) {
      budget = { start: clock(), count: 0, blocked: budget?.blocked ?? 0 };
      budgets.set(host, budget);
    }
    if (budget.blocked > clock() || ++budget.count > 20)
      throw new Error("Market provider is busy. Retry in a minute.");
    const response = await fetcher(url, {
      headers,
      // Edge runtimes support manual; non-2xx responses below reject redirects.
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) budget.blocked = clock() + 60_000;
    if (!response.ok) throw new Error("Market provider unavailable.");
    return response.json();
  }
  async function memo<T>(key: string, ttl: number, run: () => Promise<T>): Promise<T> {
    const found = cache.get(key);
    if (found && found.until > clock()) return found.value as T;
    if (pending.has(key)) return pending.get(key) as Promise<T>;
    if (pending.size >= 12) throw new Error("Market provider is busy. Retry shortly.");
    const task = run()
      .then((value) => {
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(key, { value, until: clock() + ttl });
        return value;
      })
      .catch((error) => {
        if (key.startsWith("chart:") && found && found.until + 86_100_000 > clock())
          return { ...(found.value as PriceHistory), stale: true } as T;
        throw error;
      })
      .finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }
  const matches = (a: string, b: string, network: string) =>
    network === "solana" ? a === b : a.toLowerCase() === b.toLowerCase();
  async function search(query: string) {
    return memo(`search:${query}`, 60_000, async () => {
      const raw = z
        .object({ pairs: z.array(pairSchema).nullable() })
        .parse(
          await request(
            `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(query)}`,
          ),
        );
      const unique = new Map<string, TokenQuote>();
      for (const pair of [...(raw.pairs ?? [])].sort(
        (a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0),
      )) {
        const parsed = onchainSchema.safeParse({
          network: pair.chainId,
          address: pair.baseToken.address,
        });
        if (!parsed.success) continue;
        const ref = parsed.data,
          id = marketKey(ref);
        if (!unique.has(id)) unique.set(id, quote(pair, ref));
      }
      return [...unique.values()].slice(0, 20);
    });
  }
  function quote(pair: z.infer<typeof pairSchema>, ref: OnchainRef): TokenQuote {
    return {
      id: marketKey(ref),
      onchain: ref,
      name: pair.baseToken.name,
      symbol: pair.baseToken.symbol,
      price: pair.priceUsd != null && pair.priceUsd > 0 ? pair.priceUsd : null,
      marketCap: pair.marketCap != null && pair.marketCap > 0 ? pair.marketCap : null,
      volume: pair.volume?.h24 != null && pair.volume.h24 >= 0 ? pair.volume.h24 : null,
      change24h: pair.priceChange?.h24 ?? null,
      rank: null,
      image: null,
      updatedAt: new Date(clock()).toISOString(),
      source: "DexScreener",
      metricsSource: "DexScreener",
    };
  }
  async function snapshot(input: OnchainRef) {
    const ref = onchainSchema.parse(input);
    return memo(`quote:${marketKey(ref)}`, 60_000, async () => {
      let result: TokenQuote | null = null;
      try {
        const pairs = z
          .array(pairSchema)
          .parse(
            await request(`https://api.dexscreener.com/tokens/v1/${ref.network}/${ref.address}`),
          );
        const pair = pairs
          .filter(
            (p) =>
              p.chainId === ref.network && matches(p.baseToken.address, ref.address, ref.network),
          )
          .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
        if (pair) result = quote(pair, ref);
      } catch {
        /* Try independently hosted Jupiter below for Solana. */
      }
      if (!result) {
        try {
          const network = chains[ref.network];
          const token = z
            .object({
              data: z.object({
                id: z.string(),
                attributes: z.object({
                  address: z.string(),
                  name: z.string(),
                  symbol: z.string(),
                  price_usd: optionalNumber,
                  market_cap_usd: optionalNumber,
                  volume_usd: z.object({ h24: optionalNumber }).nullish(),
                }),
              }),
            })
            .parse(
              await request(
                `https://api.geckoterminal.com/api/v2/networks/${network}/tokens/${ref.address}`,
              ),
            );
          const attrs = token.data.attributes;
          if (
            matches(attrs.address, ref.address, ref.network) &&
            matches(token.data.id, `${network}_${ref.address}`, ref.network)
          ) {
            result = {
              id: marketKey(ref),
              onchain: ref,
              name: attrs.name,
              symbol: attrs.symbol,
              price: attrs.price_usd != null && attrs.price_usd > 0 ? attrs.price_usd : null,
              marketCap:
                attrs.market_cap_usd != null && attrs.market_cap_usd > 0
                  ? attrs.market_cap_usd
                  : null,
              volume:
                attrs.volume_usd?.h24 != null && attrs.volume_usd.h24 >= 0
                  ? attrs.volume_usd.h24
                  : null,
              change24h: null,
              rank: null,
              image: null,
              updatedAt: new Date(clock()).toISOString(),
              source: "GeckoTerminal",
              metricsSource: "GeckoTerminal",
            };
          }
        } catch {
          /* A snapshot outage must not prevent an independent Jupiter request. */
        }
      }
      if (ref.network === "solana" && jupiterKey) {
        try {
          const raw = z
            .record(
              z.object({
                usdPrice: z.number().positive().finite(),
                priceChange24h: z.number().finite().optional(),
              }),
            )
            .parse(
              await request(`https://api.jup.ag/price/v3?ids=${ref.address}`, {
                "x-api-key": jupiterKey,
              }),
            );
          const price = raw[ref.address];
          if (price && result)
            result = {
              ...result,
              price: price.usdPrice,
              change24h: price.priceChange24h ?? null,
              source: "Jupiter",
            };
          if (price && !result) {
            const tokens = z
              .array(z.object({ id: z.string(), name: z.string(), symbol: z.string() }))
              .parse(
                await request(`https://api.jup.ag/tokens/v2/search?query=${ref.address}`, {
                  "x-api-key": jupiterKey,
                }),
              );
            const token = tokens.find((t) => t.id === ref.address);
            if (token)
              result = {
                ...token,
                id: marketKey(ref),
                onchain: ref,
                price: price.usdPrice,
                source: "Jupiter",
                marketCap: null,
                volume: null,
                change24h: price.priceChange24h ?? null,
                rank: null,
                image: null,
                updatedAt: new Date(clock()).toISOString(),
              };
          }
        } catch {
          /* Missing Jupiter price is normal for illiquid tokens. */
        }
      }
      if (!result)
        throw new Error(
          "No verified market snapshot is available for this contract. Retry shortly.",
        );
      return result;
    });
  }
  async function chart(input: OnchainRef, days: 1 | 7 | 30 | 90): Promise<PriceHistory> {
    const ref = onchainSchema.parse(input);
    return memo(`chart:${marketKey(ref)}:${days}`, 300_000, async () => {
      const network = chains[ref.network];
      const pools = z
        .object({
          data: z.array(
            z.object({
              attributes: z.object({ address: z.string(), reserve_in_usd: optionalNumber }),
              relationships: z.object({
                base_token: z.object({ data: z.object({ id: z.string() }) }),
                quote_token: z.object({ data: z.object({ id: z.string() }) }),
              }),
            }),
          ),
        })
        .parse(
          await request(
            `https://api.geckoterminal.com/api/v2/networks/${network}/tokens/${ref.address}/pools`,
          ),
        );
      const tokenId = `${network}_${ref.address}`;
      const pool = pools.data
        .filter(
          (p) =>
            matches(p.relationships.base_token.data.id, tokenId, ref.network) ||
            matches(p.relationships.quote_token.data.id, tokenId, ref.network),
        )
        .sort((a, b) => (b.attributes.reserve_in_usd ?? 0) - (a.attributes.reserve_in_usd ?? 0))[0];
      if (!pool) throw new Error("No historical pool is available for this token.");
      // A pool address is provider data, but must still be validated before URL construction.
      onchainSchema.parse({ ...ref, address: pool.attributes.address });
      const side = matches(pool.relationships.base_token.data.id, tokenId, ref.network)
        ? "base"
        : "quote";
      const frame = days <= 30 ? "hour" : "day",
        aggregate = days === 30 ? 4 : 1;
      const seconds = (frame === "day" ? 86400 : 3600) * aggregate;
      const raw = z
        .object({
          data: z.object({
            attributes: z.object({ ohlcv_list: z.array(z.array(z.number().finite()).min(6)) }),
          }),
        })
        .parse(
          await request(
            `https://api.geckoterminal.com/api/v2/networks/${network}/pools/${pool.attributes.address}/ohlcv/${frame}?aggregate=${aggregate}&limit=1000&currency=usd&token=${side}`,
          ),
        );
      const points = [
        ...new Map(
          raw.data.attributes.ohlcv_list.map((row) => [(row[0]! + seconds) * 1000, row[4]!]),
        ),
      ]
        .map(([time, price]) => ({ time, price }))
        .filter((p) => p.price > 0 && p.time <= clock() && p.time >= clock() - days * 86400000)
        .sort((a, b) => a.time - b.time);
      if (points.length < 2) throw new Error("Insufficient historical candles for this period.");
      return {
        points,
        source: "GeckoTerminal",
        retrievedAt: new Date(clock()).toISOString(),
        stale: clock() - points.at(-1)!.time > seconds * 2000,
      };
    });
  }
  return { search, snapshot, chart };
}
export const onchainProvider = createOnchainProvider(
  fetch,
  Date.now,
  process.env["JUPITER_API_KEY"],
);
