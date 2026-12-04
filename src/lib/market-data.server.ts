import { createContractChartFallback } from "./contract-chart.server";
import { createCmcMarket, cmcNumericId } from "./cmc-market.server";
import { marketConfig } from "./market-env.server";
import { createQuoteFallback } from "./quote-fallback.server";
import { createChartFallback, parseCmcIds } from "./chart-fallback.server";
import { z } from "zod";
import {
  tokenIdSchema,
  type TokenIdentity,
  type TokenQuote,
  type PricePoint,
} from "./market-input";
const chartResponse = z.object({
  prices: z.array(z.tuple([z.number().finite().positive(), z.number().finite().nonnegative()])),
});
const identity = z.object({ id: z.string(), name: z.string(), symbol: z.string() });
const nullableNumber = z.number().finite().nullable();
const nullablePositive = z.number().finite().nonnegative().nullable();
const market = identity.extend({
  current_price: nullablePositive,
  market_cap: nullablePositive,
  total_volume: nullablePositive,
  price_change_percentage_24h: nullableNumber,
  market_cap_rank: nullableNumber,
  last_updated: z.string().datetime(),
  image: z.string().nullable(),
});
/** Fixed hosts, server-only credentials, bounded caches and one in-flight request per key. */
export function createMarketProvider(
  fetcher: typeof fetch = fetch,
  clock = Date.now,
  config: { demoKey?: string | undefined; proKey?: string | undefined } = {},
) {
  const cache = new Map<string, { until: number; value: unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  const directorySnapshots = new Map<number, { savedAt: number; coins: TokenQuote[] }>();
  let lastListingDiagnostic = -Infinity;
  const reportListingFailure = (kind: string, status?: number) => {
    if (clock() - lastListingDiagnostic < 60_000) return;
    lastListingDiagnostic = clock();
    console.warn("[market-directory]", {
      provider: "CoinGecko",
      kind,
      status,
      credentialMode: config.proKey ? "pro" : config.demoKey ? "demo" : "public",
    });
  };
  let blockedUntil = 0;
  let budgetWindow = clock();
  let requestsInWindow = 0;
  const base = config.proKey
    ? "https://pro-api.coingecko.com/api/v3/"
    : "https://api.coingecko.com/api/v3/";
  async function read(
    path: string,
    params: Record<string, string>,
    ttl: number,
    options: {
      timeoutMs?: number;
      retryTransient?: boolean;
      validate?: (value: unknown) => boolean;
    } = {},
  ): Promise<unknown> {
    const listing = path === "coins/markets" && !params["ids"];
    const diagnostic = (kind: string, status?: number) => {
      if (listing) reportListingFailure(kind, status);
    };
    const url = new URL(path, base);
    url.search = new URLSearchParams(params).toString();
    const key = url.toString();
    const cached = cache.get(key);
    if (cached && cached.until > clock()) return cached.value;
    if (pending.has(key)) return pending.get(key)!;
    if (clock() < blockedUntil) {
      diagnostic("provider_cooldown");
      throw new Error("Market provider is busy. Please retry in a minute.");
    }
    // Keep concurrent distinct API requests bounded as well as the result cache.
    if (pending.size >= 12) throw new Error("Market data is busy. Please retry shortly.");
    if (clock() - budgetWindow >= 60_000) {
      budgetWindow = clock();
      requestsInWindow = 0;
    }
    if (requestsInWindow >= 20) {
      diagnostic("local_request_budget");
      throw new Error("Market data request limit reached. Please retry in a minute.");
    }
    const work = (async () => {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (config.proKey) headers["x-cg-pro-api-key"] = config.proKey;
      else if (config.demoKey) headers["x-cg-demo-api-key"] = config.demoKey;
      let value: unknown;
      const attempts = options.retryTransient ? 2 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (requestsInWindow >= 20)
          throw new Error("Market data request limit reached. Please retry in a minute.");
        requestsInWindow += 1;
        let response: Response;
        try {
          response = await fetcher(url, {
            headers,
            signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
          });
        } catch {
          if (attempt + 1 < attempts) continue;
          diagnostic("network_or_timeout");
          throw new Error("Market data is unavailable. Please retry.");
        }
        if (response.status === 429) {
          diagnostic("rate_limit", 429);
          blockedUntil = clock() + 60_000;
          throw new Error("Market provider is busy. Please retry in a minute.");
        }
        if (!response.ok) {
          if (response.status >= 500 && attempt + 1 < attempts) continue;
          diagnostic("http_error", response.status);
          throw new Error("Market data is unavailable. Please retry.");
        }
        try {
          value = await response.json();
        } catch {
          if (attempt + 1 < attempts) continue;
          diagnostic("invalid_json");
          throw new Error("Market provider returned an invalid response.");
        }
        if (options.validate && !options.validate(value))
          throw new Error("Price history is unavailable. Please retry.");
        break;
      }
      if (cache.size >= 128) cache.delete(cache.keys().next().value!);
      cache.set(key, { until: clock() + ttl, value });
      return value;
    })();
    pending.set(key, work);
    try {
      return await work;
    } finally {
      pending.delete(key);
    }
  }
  async function catalog(): Promise<TokenIdentity[]> {
    const result = z.array(identity).safeParse(await read("coins/list", {}, 6 * 60 * 60_000));
    if (!result.success) throw new Error("Token directory is unavailable. Please retry.");
    return result.data.filter((token) => tokenIdSchema.safeParse(token.id).success);
  }
  async function quotes(ids?: string[], page = 0): Promise<TokenQuote[]> {
    if (ids?.length === 0) return [];
    if (ids && ids.length > 50) throw new Error("Request up to 50 tokens at a time.");
    const params: Record<string, string> = {
      vs_currency: "usd",
      order: "market_cap_desc",
      per_page: "50",
      page: String(page + 1),
      sparkline: "false",
    };
    if (ids) params["ids"] = ids.map((id) => tokenIdSchema.parse(id)).join(",");
    let raw: unknown;
    try {
      raw = await read("coins/markets", params, 60_000);
      if (!z.array(market).safeParse(raw).success) {
        if (!ids) reportListingFailure("invalid_market_rows");
        throw new Error("Market provider returned incomplete data. Please retry.");
      }
    } catch (error) {
      // Only browsing listings can use an explicitly marked older snapshot.
      // Exact-token quotes, publication baselines and grading never use this path.
      const snapshot = !ids ? directorySnapshots.get(page) : undefined;
      const age = snapshot ? clock() - snapshot.savedAt : Infinity;
      if (snapshot && age >= 0 && age <= 15 * 60_000)
        return snapshot.coins.map((coin) => ({ ...coin, stale: true }));
      throw error;
    }
    const result = z.array(market).safeParse(raw);
    if (!result.success) throw new Error("Market provider returned incomplete data. Please retry.");
    if (ids && result.data.some((row) => !ids.includes(row.id)))
      throw new Error("Market provider returned a different token. Please retry.");
    const coins: TokenQuote[] = result.data.map((row) => ({
      id: row.id,
      name: row.name,
      symbol: row.symbol,
      price: row.current_price,
      marketCap: row.market_cap,
      volume: row.total_volume,
      change24h: row.price_change_percentage_24h,
      rank: row.market_cap_rank,
      updatedAt: row.last_updated,
      image:
        row.image?.startsWith("https://coin-images.coingecko.com/") ||
        row.image?.startsWith("https://assets.coingecko.com/")
          ? row.image
          : null,
    }));
    if (!ids && coins.length) {
      if (!directorySnapshots.has(page) && directorySnapshots.size >= 12)
        directorySnapshots.delete(directorySnapshots.keys().next().value!);
      // Preserve the first retrieval time across normal one-minute cache hits.
      const existing = directorySnapshots.get(page);
      const sameObservations =
        existing &&
        existing.coins.length === coins.length &&
        existing.coins.every(
          (coin, index) =>
            coin.id === coins[index]?.id && coin.updatedAt === coins[index]?.updatedAt,
        );
      if (!sameObservations) directorySnapshots.set(page, { savedAt: clock(), coins });
    }
    return coins;
  }
  async function chart(
    id: string,
    days: 1 | 7 | 30 | 90,
    policy = { timeoutMs: 20_000, retryTransient: true },
  ): Promise<PricePoint[]> {
    tokenIdSchema.parse(id);
    const result = chartResponse.safeParse(
      await read(`coins/${id}/market_chart`, { vs_currency: "usd", days: String(days) }, 300_000, {
        ...policy,
        validate: (value) => chartResponse.safeParse(value).success,
      }),
    );
    if (!result.success) throw new Error("Price history is unavailable. Please retry.");
    return [
      ...new Map(
        result.data.prices
          .filter(([time]) => time <= clock() + 60_000)
          .map(([time, price]) => [time, { time, price }]),
      ).values(),
    ].sort((a, b) => a.time - b.time);
  }
  return { catalog, quotes, chart };
}
function providers(config: ReturnType<typeof marketConfig>) {
  const market = createMarketProvider(fetch, Date.now, config);
  const cmc = createCmcMarket(config.cmcKey);
  const backupQuotes = createQuoteFallback(market.quotes, fetch, Date.now, {
    cmcKey: config.cmcKey,
  });
  const chart = createChartFallback(
    (id, days, hasBackup) => {
      if (id.startsWith("cmc-"))
        return Promise.reject(new Error("CoinMarketCap ID is not a CoinGecko ID."));
      return market.chart(
        id,
        days,
        hasBackup ? { timeoutMs: 10_000, retryTransient: false } : undefined,
      );
    },
    fetch,
    Date.now,
    { cmcKey: config.cmcKey, cmcIds: parseCmcIds(config.cmcIds) },
  );
  return {
    market,
    chart: {
      chart: createContractChartFallback(chart.chart, cmc.contract, async (ref, days) =>
        (await import("./onchain-market.server")).onchainProvider.chart(ref, days),
      ),
    },
    async catalog() {
      try {
        return await market.catalog();
      } catch {
        return cmc.catalog();
      }
    },
    async quotes(ids?: string[], page = 0): Promise<TokenQuote[]> {
      if (!ids) {
        try {
          return await market.quotes(undefined, page);
        } catch {
          /* Try complete backup listings. */
        }
        try {
          return await cmc.listings(page);
        } catch {
          return backupQuotes(undefined, page);
        }
      }
      const cmcIds = ids.filter((id) => id.startsWith("cmc-") && cmcNumericId(id));
      const otherIds = ids.filter((id) => !cmcIds.includes(id));
      const rows = await Promise.all([cmc.quotes(cmcIds), backupQuotes(otherIds, page)]);
      return ids.flatMap((id) => rows.flat().filter((a) => a.id === id));
    },
  };
}
// Keep bounded caches while selecting credentials at request time, not module startup.
const instances = new Map<string, ReturnType<typeof providers>>();
function current() {
  const config = marketConfig();
  const key = JSON.stringify(config);
  let instance = instances.get(key);
  if (!instance) {
    if (instances.size >= 4) instances.delete(instances.keys().next().value!);
    instance = providers(config);
    instances.set(key, instance);
  }
  return instance;
}
export const marketProvider = {
  catalog: () => current().catalog(),
  quotes: (ids?: string[], page = 0) => current().market.quotes(ids, page),
  chart: (id: string, days: 1 | 7 | 30 | 90) => current().market.chart(id, days),
};
export const chartProvider = {
  chart: (id: string, days: 1 | 7 | 30 | 90) => current().chart.chart(id, days),
};
export const unifiedMarketProvider = {
  ...marketProvider,
  quotes: (ids?: string[], page = 0) => current().quotes(ids, page),
};
