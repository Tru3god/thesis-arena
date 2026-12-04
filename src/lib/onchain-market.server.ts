import { z } from "zod";
import { marketConfig } from "./market-env.server";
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
export function createOnchainProvider(
  fetcher = fetch,
  clock = Date.now,
  jupiterKey?: string,
  config: { proKey?: string | undefined; demoKey?: string | undefined } = {},
) {
  const cgBase = config.proKey
    ? "https://pro-api.coingecko.com/api/v3/onchain"
    : "https://api.coingecko.com/api/v3/onchain";
  const cgHeaders: Record<string, string> = config.proKey
    ? { "x-cg-pro-api-key": config.proKey }
    : config.demoKey
      ? { "x-cg-demo-api-key": config.demoKey }
      : {};
  const configured = !!(config.proKey || config.demoKey);
  const cgToken = z.object({
    id: z.string(),
    attributes: z.object({
      address: z.string(),
      name: z.string(),
      symbol: z.string(),
      price_usd: optionalNumber,
      market_cap_usd: optionalNumber,
      volume_usd: z.object({ h24: optionalNumber }).nullish(),
    }),
  });
  function tokenQuote(token: z.infer<typeof cgToken>, ref: OnchainRef): TokenQuote {
    const a = token.attributes;
    const network = chains[ref.network];
    if (
      !matches(a.address, ref.address, ref.network) ||
      !matches(token.id, `${network}_${ref.address}`, ref.network)
    )
      throw new Error("Market provider returned a different token.");
    return {
      id: marketKey(ref),
      onchain: ref,
      name: a.name,
      symbol: a.symbol,
      price: a.price_usd != null && a.price_usd > 0 ? a.price_usd : null,
      marketCap: a.market_cap_usd != null && a.market_cap_usd > 0 ? a.market_cap_usd : null,
      volume: a.volume_usd?.h24 != null && a.volume_usd.h24 >= 0 ? a.volume_usd.h24 : null,
      change24h: null,
      rank: null,
      image: null,
      updatedAt: new Date(clock()).toISOString(),
      source: "CoinGecko",
      metricsSource: "CoinGecko",
    };
  }
  async function coinGeckoSearch(query: string): Promise<TokenQuote[]> {
    const relation = z.object({ data: z.object({ id: z.string() }) });
    const raw = z
      .object({
        data: z.array(
          z.object({
            id: z.string().optional(),
            attributes: z.object({
              base_token_price_usd: optionalNumber,
              reserve_in_usd: optionalNumber,
              market_cap_usd: optionalNumber,
              volume_usd: z.object({ h24: optionalNumber }).nullish(),
              price_change_percentage: z.object({ h24: optionalNumber }).nullish(),
            }),
            relationships: z.object({
              base_token: relation,
              quote_token: relation,
              network: relation.optional(),
            }),
          }),
        ),
        // JSON:API can include other resource types (for example a DEX).
        included: z.array(z.unknown()).default([]),
      })
      .parse(
        await request(
          `${cgBase}/search/pools?query=${encodeURIComponent(query)}&include=base_token,quote_token`,
          cgHeaders,
        ),
      );
    const tokens = raw.included.flatMap((resource) => {
      const parsed = cgToken.safeParse(resource);
      return parsed.success ? [parsed.data] : [];
    });
    const unique = new Map<string, TokenQuote>();
    for (const pool of raw.data.sort(
      (a, b) => (b.attributes.reserve_in_usd ?? 0) - (a.attributes.reserve_in_usd ?? 0),
    )) {
      // Search responses identify the network in the pool ID; the network
      // relationship is not guaranteed to be present.
      const network = pool.relationships.network?.data.id ?? pool.id?.split("_")[0];
      const net = Object.entries(chains).find(([, id]) => id === network)?.[0];
      const base = tokens.find((t) => t.id === pool.relationships.base_token.data.id);
      if (!base) continue;
      const parsed = onchainSchema.safeParse({ network: net, address: base.attributes.address });
      if (!parsed.success) continue;
      const ref = parsed.data;
      const a = pool.attributes;
      const q = tokenQuote(
        {
          ...base,
          attributes: {
            ...base.attributes,
            price_usd: a.base_token_price_usd,
            market_cap_usd: a.market_cap_usd,
            volume_usd: a.volume_usd,
          },
        },
        ref,
      );
      q.change24h = a.price_change_percentage?.h24 ?? null;
      if (!unique.has(q.id)) unique.set(q.id, q);
      // Exact contract searches must also discover a token appearing on the quote side.
      const quoted = tokens.find((t) => t.id === pool.relationships.quote_token.data.id);
      if (quoted && matches(quoted.attributes.address, query, ref.network)) {
        const quoteRef = onchainSchema.safeParse({
          network: net,
          address: quoted.attributes.address,
        });
        if (quoteRef.success) {
          const exact = await coinGeckoSnapshot(quoteRef.data);
          unique.set(exact.id, exact);
        }
      }
    }
    return [...unique.values()].slice(0, 20);
  }
  async function coinGeckoSnapshot(ref: OnchainRef) {
    const raw = z
      .object({ data: cgToken })
      .parse(
        await request(`${cgBase}/networks/${chains[ref.network]}/tokens/${ref.address}`, cgHeaders),
      );
    const q = tokenQuote(raw.data, ref);
    if (q.price === null) throw new Error("CoinGecko price unavailable.");
    return q;
  }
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
      if (configured) {
        try {
          return await coinGeckoSearch(query);
        } catch {
          /* Labelled DexScreener fallback on an upstream failure. */
        }
      }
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
      if (configured) {
        try {
          return await coinGeckoSnapshot(ref);
        } catch {
          /* Preserve the actual fallback provider in the snapshot evidence. */
        }
      }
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
    if (configured) {
      try {
        return await poolChart(input, days, true);
      } catch {
        /* Fetch both pools and candles from the labelled fallback. */
      }
    }
    return poolChart(input, days, false);
  }
  async function poolChart(
    input: OnchainRef,
    days: 1 | 7 | 30 | 90,
    primary: boolean,
  ): Promise<PriceHistory> {
    const ref = onchainSchema.parse(input);
    return memo(
      `chart:${primary ? "coingecko" : "geckoterminal"}:${marketKey(ref)}:${days}`,
      300_000,
      async () => {
        const network = chains[ref.network];
        const base = primary ? cgBase : "https://api.geckoterminal.com/api/v2";
        const headers = primary ? cgHeaders : {};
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
          .parse(await request(`${base}/networks/${network}/tokens/${ref.address}/pools`, headers));
        const tokenId = `${network}_${ref.address}`;
        const pool = pools.data
          .filter(
            (p) =>
              matches(p.relationships.base_token.data.id, tokenId, ref.network) ||
              matches(p.relationships.quote_token.data.id, tokenId, ref.network),
          )
          .sort(
            (a, b) => (b.attributes.reserve_in_usd ?? 0) - (a.attributes.reserve_in_usd ?? 0),
          )[0];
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
              `${base}/networks/${network}/pools/${pool.attributes.address}/ohlcv/${frame}?aggregate=${aggregate}&limit=1000&currency=usd&token=${side}`,
              headers,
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
          source: primary ? "CoinGecko" : "GeckoTerminal",
          retrievedAt: new Date(clock()).toISOString(),
          stale: clock() - points.at(-1)!.time > seconds * 2000,
        };
      },
    );
  }
  return { search, snapshot, chart };
}
// Resolve request-scoped Cloudflare secrets before selecting a bounded provider cache.
const instances = new Map<string, ReturnType<typeof createOnchainProvider>>();
function currentProvider() {
  const config = marketConfig();
  const jupiterKey = process.env["JUPITER_API_KEY"];
  const key = JSON.stringify([config.proKey, config.demoKey, jupiterKey]);
  let instance = instances.get(key);
  if (!instance) {
    if (instances.size >= 4) instances.delete(instances.keys().next().value!);
    instance = createOnchainProvider(fetch, Date.now, jupiterKey, config);
    instances.set(key, instance);
  }
  return instance;
}
export const onchainProvider = {
  search: (query: string) => currentProvider().search(query),
  snapshot: (ref: OnchainRef) => currentProvider().snapshot(ref),
  chart: (ref: OnchainRef, days: 1 | 7 | 30 | 90) => currentProvider().chart(ref, days),
};
