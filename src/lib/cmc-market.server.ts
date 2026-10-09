import { onchainSchema, type OnchainRef } from "./onchain-input";
import { z } from "zod";
import { chartIdentities } from "./chart-identities";
import type { TokenIdentity, TokenQuote } from "./market-input";
const asset = z.object({ id: z.number().int().positive(), name: z.string(), symbol: z.string() });
const metric = z.number().finite().nonnegative().nullable();
const row = asset.extend({
  cmc_rank: z.number().int().positive().nullable(),
  quote: z.object({
    USD: z.object({
      price: metric,
      market_cap: metric,
      volume_24h: metric,
      percent_change_24h: z.number().finite().nullable(),
      last_updated: z.string().datetime(),
    }),
  }),
});
export function cmcTokenId(id: number) {
  return Object.values(chartIdentities).find((a) => a.cmcId === id)?.id ?? `cmc-${id}`;
}
export function cmcNumericId(id: string): number | undefined {
  const known = Object.hasOwn(chartIdentities, id) ? chartIdentities[id]!.cmcId : undefined;
  if (known) return known;
  if (!/^cmc-[1-9]\d*$/.test(id)) return undefined;
  const parsed = Number(id.slice(4));
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}
export function createCmcMarket(key?: string, fetcher: typeof fetch = fetch, clock = Date.now) {
  const cache = new Map<string, { until: number; value: unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  let windowStart = clock(),
    count = 0,
    blockedUntil = 0;
  async function read(path: string, params: Record<string, string>, ttl: number): Promise<unknown> {
    if (!key) throw new Error("CoinMarketCap is not configured.");
    const url = new URL(path, "https://pro-api.coinmarketcap.com/");
    url.search = new URLSearchParams(params).toString();
    const id = url.toString(),
      cached = cache.get(id);
    if (cached && cached.until > clock()) return cached.value;
    if (pending.has(id)) return pending.get(id)!;
    if (clock() - windowStart >= 60_000) {
      windowStart = clock();
      count = 0;
    }
    if (clock() < blockedUntil || count >= 40 || pending.size >= 12)
      throw new Error("CoinMarketCap is busy. Please retry shortly.");
    count++;
    const work = (async () => {
      try {
        const response = await fetcher(url, {
          headers: { "X-CMC_PRO_API_KEY": key },
          signal: AbortSignal.timeout(10000),
        });
        if (response.status === 429) blockedUntil = clock() + 60_000;
        if (!response.ok) throw new Error("unavailable");
        const parsed = z
          .object({ status: z.object({ error_code: z.literal(0) }), data: z.unknown() })
          .parse(await response.json());
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(id, { until: clock() + ttl, value: parsed.data });
        return parsed.data;
      } catch {
        throw new Error("CoinMarketCap data is unavailable. Check provider access and quota.");
      }
    })();
    pending.set(id, work);
    try {
      return await work;
    } finally {
      pending.delete(id);
    }
  }
  const identity = (a: z.infer<typeof asset>): TokenIdentity => ({
    id: cmcTokenId(a.id),
    name: a.name,
    symbol: a.symbol,
    directorySource: "CoinMarketCap",
  });
  const quote = (a: z.infer<typeof row>): TokenQuote => ({
    ...identity(a),
    price: a.quote.USD.price,
    marketCap: a.quote.USD.market_cap,
    volume: a.quote.USD.volume_24h,
    change24h: a.quote.USD.percent_change_24h,
    rank: a.cmc_rank,
    updatedAt: a.quote.USD.last_updated,
    image: null,
    source: "CoinMarketCap",
  });
  let catalogPending: Promise<TokenIdentity[]> | undefined;
  async function catalog() {
    if (catalogPending) return catalogPending;
    const work = (async () => {
      const all: TokenIdentity[] = [];
      for (let page = 0; page < 20; page++) {
        const rows = z.array(asset).parse(
          await read(
            "v1/cryptocurrency/map",
            {
              start: String(page * 5000 + 1),
              limit: "5000",
              listing_status: "active",
              sort: "id",
            },
            6 * 60 * 60_000,
          ),
        );
        all.push(...rows.map(identity));
        if (rows.length < 5000) return [...new Map(all.map((a) => [a.id, a])).values()];
      }
      throw new Error("Token directory exceeds the supported request size.");
    })();
    catalogPending = work;
    try {
      return await work;
    } finally {
      catalogPending = undefined;
    }
  }
  async function listings(page: number) {
    z.number().int().min(0).max(100).parse(page);
    return z
      .array(row)
      .parse(
        await read(
          "v1/cryptocurrency/listings/latest",
          {
            start: String(page * 50 + 1),
            limit: "50",
            convert: "USD",
            sort: "market_cap",
            sort_dir: "desc",
          },
          60_000,
        ),
      )
      .map(quote);
  }
  async function quotes(ids: string[]) {
    if (!ids.length) return [];
    if (ids.length > 50) throw new Error("Request up to 50 tokens at a time.");
    const numeric = ids.map(cmcNumericId);
    if (numeric.some((id) => id === undefined))
      throw new Error("Unsupported CoinMarketCap token identity.");
    const data = z
      .record(z.string(), row)
      .parse(
        await read(
          "v1/cryptocurrency/quotes/latest",
          { id: numeric.join(","), convert: "USD" },
          60_000,
        ),
      );
    return ids.flatMap((id, i) => {
      const a = data[String(numeric[i])];
      if (!a) return [];
      if (a.id !== numeric[i]) throw new Error("CoinMarketCap returned a different token.");
      return [quote(a)];
    });
  }
  async function contract(id: string): Promise<OnchainRef> {
    const numeric = cmcNumericId(id);
    if (!numeric) throw new Error("Unsupported CoinMarketCap token identity.");
    const data = z
      .record(
        z.string(),
        z.object({
          id: z.number().int().positive(),
          platform: z.object({ slug: z.string(), token_address: z.string() }).nullable(),
        }),
      )
      .parse(await read("v2/cryptocurrency/info", { id: String(numeric) }, 6 * 60 * 60_000));
    const metadata = data[String(numeric)];
    if (!metadata || metadata.id !== numeric || !metadata.platform)
      throw new Error("No exact token contract metadata is available.");
    const platforms: Record<string, OnchainRef["network"]> = {
      solana: "solana",
      ethereum: "ethereum",
      base: "base",
      polygon: "polygon",
      "polygon-ecosystem": "polygon",
      "bnb-smart-chain": "bsc",
      arbitrum: "arbitrum",
    };
    const slug = metadata.platform.slug;
    const network = Object.hasOwn(platforms, slug) ? platforms[slug] : undefined;
    if (!network) throw new Error("Historical charts do not support this token's network yet.");
    return onchainSchema.parse({ network, address: metadata.platform.token_address });
  }
  return { catalog, listings, quotes, contract };
}
