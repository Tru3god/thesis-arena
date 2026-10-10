import { z } from "zod";
import { cmcNumericId } from "./cmc-market.server";
import { chartIdentity } from "./chart-identities";
import { tokenIdSchema, type PricePoint, type PriceHistory } from "./market-input";

type Days = 1 | 7 | 30 | 90;
type Source = PriceHistory["source"];
const DAY = 86_400_000;
const point = z.object({
  time: z.number().finite().positive(),
  price: z.number().finite().positive(),
});
const cmcResponse = z.object({
  status: z.object({ error_code: z.literal(0) }),
  data: z.array(
    z.object({
      id: z.number().int(),
      quotes: z.array(
        z.object({
          timestamp: z.string().datetime(),
          quote: z.object({ USD: z.object({ price: z.number().finite().positive() }) }),
        }),
      ),
    }),
  ),
});
const numberText = z.string().transform(Number).pipe(z.number().finite().positive());
const krakenResponse = z.object({
  error: z.array(z.string()).length(0),
  result: z.record(
    z.union([
      z.number(),
      z.array(
        z.tuple([
          z.number().positive(),
          numberText,
          numberText,
          numberText,
          numberText,
          numberText,
          z.string(),
          z.number(),
        ]),
      ),
    ]),
  ),
});
const coinbaseResponse = z.array(
  z.tuple([
    z.number().positive(),
    z.number().positive(),
    z.number().positive(),
    z.number().positive(),
    z.number().positive(),
    z.number().nonnegative(),
  ]),
);

/** Optional server-owned IDs let operators extend CMC coverage after verifying each asset. */
export function parseCmcIds(value?: string) {
  if (!value) return {} as Record<string, number>;
  try {
    return z.record(tokenIdSchema, z.number().int().positive()).parse(JSON.parse(value));
  } catch {
    // Do not log configuration contents or expose secrets in a response.
    console.warn("CoinMarketCap token ID mapping is invalid; using built-in mappings only.");
    return {} as Record<string, number>;
  }
}

export function createChartFallback(
  primary: (id: string, days: Days, hasBackup: boolean) => Promise<PricePoint[]>,
  fetcher: typeof fetch = fetch,
  clock = Date.now,
  config: { cmcKey?: string | undefined; cmcIds?: Record<string, number> } = {},
) {
  // Cache snapshots only for this server process; bounded retention, no fabricated history.
  const snapshots = new Map<string, PriceHistory>();
  const pending = new Map<string, Promise<PriceHistory>>();
  const blocked = new Map<Source, number>();
  const failedAssets = new Map<string, number>();
  const budgets = new Map<Source, { since: number; count: number }>();
  async function json(source: Source, url: URL, headers: Record<string, string> = {}) {
    if ((blocked.get(source) ?? 0) > clock()) throw new Error("Provider cooling down");
    let budget = budgets.get(source);
    if (!budget || clock() - budget.since >= 60_000) {
      budget = { since: clock(), count: 0 };
      budgets.set(source, budget);
    }
    if (budget.count >= 20) throw new Error("Provider request budget reached");
    budget.count++;
    const response = await fetcher(url, {
      headers: { Accept: "application/json", ...headers },
      // Edge runtimes support manual; non-2xx responses below reject redirects.
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      if (response.status === 429) blocked.set(source, clock() + 60_000);
      if (response.status === 401 || response.status === 403)
        blocked.set(source, clock() + 300_000);
      throw new Error("Backup provider unavailable");
    }
    return response.json() as Promise<unknown>;
  }
  function normalize(points: PricePoint[], days: Days, intervalMs?: number) {
    const parsed = z.array(point).max(10000).parse(points);
    const now = clock();
    const values = [
      ...new Map(
        parsed.filter((p) => p.time >= now - days * DAY && p.time <= now).map((p) => [p.time, p]),
      ).values(),
    ].sort((a, b) => a.time - b.time);
    // Reject empty/partial/stale series instead of silently displaying a different period.
    const tolerance = intervalMs ?? (days <= 1 ? 3_600_000 : days <= 30 ? 4 * 3_600_000 : 2 * DAY);
    if (
      values.length < 2 ||
      (intervalMs !== undefined && values[0]!.time > now - days * DAY + tolerance * 2) ||
      values.at(-1)!.time < now - tolerance * 2
    )
      throw new Error("Incomplete historical coverage");
    return values;
  }
  async function chart(id: string, days: Days): Promise<PriceHistory> {
    tokenIdSchema.parse(id);
    const key = `${id}:${days}`;
    const cached = snapshots.get(key);
    const age = cached ? clock() - Date.parse(cached.retrievedAt) : Infinity;
    if (cached && age < 300_000) return cached;
    if (pending.has(key)) return pending.get(key)!;
    if (pending.size >= 12) {
      if (cached && age < DAY) return { ...cached, stale: true };
      throw new Error("Price history is busy. Please retry shortly.");
    }
    const work = (async () => {
      const identity = chartIdentity(id);
      const cmcId =
        config.cmcIds && Object.hasOwn(config.cmcIds, id) ? config.cmcIds[id] : cmcNumericId(id);
      const hasBackup = !!identity || !!(config.cmcKey && cmcId);
      const attempts: { source: Source; intervalMs?: number; read: () => Promise<PricePoint[]> }[] =
        [{ source: "CoinGecko", read: () => primary(id, days, hasBackup) }];
      if (config.cmcKey && cmcId) {
        const hourly = days <= 30;
        attempts.push({
          source: "CoinMarketCap",
          intervalMs: hourly ? 3_600_000 : DAY,
          read: async () => {
            const url = new URL(
              "https://pro-api.coinmarketcap.com/v3/cryptocurrency/quotes/historical",
            );
            url.search = new URLSearchParams({
              id: String(cmcId),
              count: String(hourly ? days * 24 + 1 : days + 1),
              interval: hourly ? "hourly" : "daily",
              convert: "USD",
            }).toString();
            const payload = cmcResponse.parse(
              await json("CoinMarketCap", url, { "X-CMC_PRO_API_KEY": config.cmcKey! }),
            );
            if (payload.data.length !== 1 || payload.data[0]!.id !== cmcId)
              throw new Error("Wrong token");
            return payload.data[0]!.quotes.map((p) => ({
              time: Date.parse(p.timestamp),
              price: p.quote.USD.price,
            }));
          },
        });
      }
      if (identity) {
        const krakenMinutes = days === 1 ? 5 : days === 7 ? 15 : days === 30 ? 240 : 1440;
        attempts.push({
          source: "Kraken",
          intervalMs: krakenMinutes * 60_000,
          read: async () => {
            const url = new URL("https://api.kraken.com/0/public/OHLC");
            url.search = new URLSearchParams({
              pair: identity.krakenPair,
              interval: String(krakenMinutes),
              since: String(Math.floor((clock() - days * DAY) / 1000)),
            }).toString();
            const payload = krakenResponse.parse(await json("Kraken", url));
            const entries = Object.entries(payload.result).filter(([key]) => key !== "last");
            if (entries.length !== 1 || !Array.isArray(entries[0]![1]))
              throw new Error("Wrong pair");
            // Internal Kraken names differ from display names; bind them explicitly.
            const expected =
              id === "bitcoin" ? "XXBTZUSD" : id === "ethereum" ? "XETHZUSD" : "SOLUSD";
            if (entries[0]![0] !== expected && entries[0]![0] !== identity.krakenPair)
              throw new Error("Wrong pair");
            return entries[0]![1]
              .slice(0, -1)
              .map((row) => ({ time: (row[0] + krakenMinutes * 60) * 1000, price: row[4] }));
          },
        });
        const seconds = days === 1 ? 300 : days === 7 ? 3600 : days === 30 ? 21600 : 86400;
        attempts.push({
          source: "Coinbase",
          intervalMs: seconds * 1000,
          read: async () => {
            const url = new URL(
              `https://api.exchange.coinbase.com/products/${identity.coinbaseProduct}/candles`,
            );
            url.search = new URLSearchParams({
              granularity: String(seconds),
              start: new Date(clock() - days * DAY).toISOString(),
              end: new Date(clock()).toISOString(),
            }).toString();
            const rows = coinbaseResponse.parse(await json("Coinbase", url));
            return rows.map((row) => ({ time: (row[0] + seconds) * 1000, price: row[4] }));
          },
        });
      }
      for (const attempt of attempts) {
        if (
          (blocked.get(attempt.source) ?? 0) > clock() ||
          (failedAssets.get(`${attempt.source}:${id}`) ?? 0) > clock()
        )
          continue;
        try {
          const points = normalize(await attempt.read(), days, attempt.intervalMs);
          const history: PriceHistory = {
            points,
            source: attempt.source,
            retrievedAt: new Date(clock()).toISOString(),
            stale: false,
          };
          if (snapshots.size >= 128 && !snapshots.has(key))
            snapshots.delete(snapshots.keys().next().value!);
          snapshots.set(key, history);
          return history;
        } catch (error) {
          if (failedAssets.size >= 512) failedAssets.delete(failedAssets.keys().next().value!);
          failedAssets.set(`${attempt.source}:${id}`, clock() + 15_000);
          if (
            attempt.source === "CoinGecko" &&
            error instanceof Error &&
            error.message.includes("retry in a minute")
          )
            blocked.set("CoinGecko", clock() + 60_000);
        }
      }
      if (cached && age < DAY) return { ...cached, stale: true };
      throw new Error(
        "Price history is unavailable from all supported providers. Please retry shortly.",
      );
    })();
    pending.set(key, work);
    try {
      return await work;
    } finally {
      pending.delete(key);
    }
  }
  return { chart };
}
