import { z } from "zod";
import { chartIdentity } from "./chart-identities";
import { tokenIdSchema, type TokenQuote } from "./market-input";

const positive = z
  .union([z.number(), z.string().min(1)])
  .pipe(z.coerce.number().finite().positive());
const nullableMetric = z.number().finite().nonnegative().nullable();
const krakenKeys: Record<string, string> = {
  bitcoin: "XXBTZUSD",
  ethereum: "XETHZUSD",
  solana: "SOLUSD",
};
const cmcQuote = z.object({
  id: z.number(),
  cmc_rank: z.number().nullable(),
  quote: z.object({
    USD: z.object({
      price: positive,
      market_cap: nullableMetric,
      volume_24h: nullableMetric,
      percent_change_24h: z.number().finite().nullable(),
      last_updated: z.string().datetime(),
    }),
  }),
});

/** Backups use explicit native-asset identities, never symbol matches or historical closes. */
export function createQuoteFallback(
  primary: (ids?: string[], page?: number) => Promise<TokenQuote[]>,
  fetcher: typeof fetch = fetch,
  clock = Date.now,
  config: { cmcKey?: string | undefined } = {},
) {
  const cache = new Map<string, { until: number; quote: TokenQuote }>();
  const pending = new Map<string, Promise<TokenQuote | null>>();
  const budgets = new Map<string, { start: number; count: number; blocked: number }>();
  const fresh = (q: TokenQuote) =>
    q.price !== null &&
    Number.isFinite(q.price) &&
    q.price > 0 &&
    Number.isFinite(Date.parse(q.updatedAt)) &&
    clock() - Date.parse(q.updatedAt) <= 900_000 &&
    Date.parse(q.updatedAt) <= clock() + 60_000;
  async function read(provider: string, url: string, headers?: Record<string, string>) {
    let budget = budgets.get(provider);
    if (!budget || clock() - budget.start >= 60_000) {
      budget = { start: clock(), count: 0, blocked: budget?.blocked ?? 0 };
      budgets.set(provider, budget);
    }
    if (clock() < budget.blocked || budget.count >= 20) throw new Error("Provider busy");
    budget.count++;
    const response = await fetcher(url, {
      ...(headers ? { headers } : {}),
      signal: AbortSignal.timeout(8_000),
    });
    if ([401, 403, 429].includes(response.status)) budget.blocked = clock() + 60_000;
    if (!response.ok) throw new Error("Quote unavailable");
    return await response.json();
  }
  async function backup(id: string): Promise<TokenQuote | null> {
    const identity = chartIdentity(id);
    if (!identity) return null;
    const cached = cache.get(id);
    if (cached && cached.until > clock() && fresh(cached.quote)) return cached.quote;
    if (pending.has(id)) return pending.get(id)!;
    if (pending.size >= 12) return null;
    const work = (async () => {
      const base = {
        id,
        name: identity.name,
        symbol: identity.symbol,
        image: null,
        marketCap: null,
        volume: null,
        change24h: null,
        rank: null,
      };
      const providers: Array<() => Promise<TokenQuote>> = [];
      if (config.cmcKey)
        providers.push(async () => {
          const result = await read(
            "CoinMarketCap",
            `https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest?id=${identity.cmcId}&convert=USD`,
            { "X-CMC_PRO_API_KEY": config.cmcKey! },
          );
          const row = cmcQuote.parse(result?.data?.[String(identity.cmcId)]);
          if (row.id !== identity.cmcId || result?.status?.error_code !== 0)
            throw new Error("Wrong asset");
          const usd = row.quote.USD;
          return {
            ...base,
            source: "CoinMarketCap",
            price: usd.price,
            marketCap: usd.market_cap,
            volume: usd.volume_24h,
            change24h: usd.percent_change_24h,
            rank: row.cmc_rank,
            updatedAt: usd.last_updated,
          };
        });
      providers.push(
        async () => {
          const result = await read(
            "Kraken",
            `https://api.kraken.com/0/public/Ticker?pair=${identity.krakenPair}`,
          );
          if (!Array.isArray(result?.error) || result.error.length)
            throw new Error("Invalid ticker");
          const price = positive.parse(result?.result?.[krakenKeys[id]!]?.c?.[0]);
          return { ...base, price, source: "Kraken", updatedAt: new Date(clock()).toISOString() };
        },
        async () => {
          const result = await read(
            "Coinbase",
            `https://api.exchange.coinbase.com/products/${identity.coinbaseProduct}/ticker`,
          );
          return {
            ...base,
            price: positive.parse(result?.price),
            source: "Coinbase",
            updatedAt: z.string().datetime().parse(result?.time),
          };
        },
      );
      for (const provider of providers) {
        try {
          const quote = await provider();
          if (!fresh(quote)) continue;
          if (cache.size >= 128) cache.delete(cache.keys().next().value!);
          cache.set(id, { until: clock() + 60_000, quote });
          return quote;
        } catch {
          /* Try the next independent provider. */
        }
      }
      return null;
    })();
    pending.set(id, work);
    try {
      return await work;
    } finally {
      pending.delete(id);
    }
  }
  return async (ids?: string[], page = 0): Promise<TokenQuote[]> => {
    if (!ids) {
      try {
        return await primary(undefined, page);
      } catch {
        const quotes = (await Promise.all(Object.keys(krakenKeys).map((id) => backup(id)))).filter(
          (quote): quote is TokenQuote => quote !== null,
        );
        if (!quotes.length)
          throw new Error(
            "Live markets are unavailable from all supported providers. Please retry.",
          );
        return quotes;
      }
    }
    if (ids.length > 50) throw new Error("Request up to 50 tokens at a time.");
    const requested = [...new Set(ids.map((id) => tokenIdSchema.parse(id)))];
    if (!requested.length) return [];
    let rows: TokenQuote[] = [];
    try {
      rows = await primary(requested, page);
    } catch {
      /* Backups are independent. */
    }
    const quotes = (
      await Promise.all(
        requested.map(async (id) => {
          const quote = rows.find((row) => row.id === id && fresh(row));
          return quote ? { ...quote, source: quote.source ?? "CoinGecko" } : backup(id);
        }),
      )
    ).filter((quote): quote is TokenQuote => quote !== null);
    if (!quotes.length)
      throw new Error("Live quotes are unavailable from all supported providers. Please retry.");
    return quotes;
  };
}
