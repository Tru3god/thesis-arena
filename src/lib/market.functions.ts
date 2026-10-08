import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  chartInputSchema,
  marketPageSchema,
  resolveToken,
  sameToken,
  tokenInputSchema,
} from "./market-input";
const provider = async () => (await import("./market-data.server")).unifiedMarketProvider;
export const getMarkets = createServerFn({ method: "GET" })
  .validator((input: unknown) => marketPageSchema.parse(input))
  .handler(async ({ data }) => {
    const coins = await (await provider()).quotes(undefined, data.page);
    const limited =
      coins.length > 0 && coins.every((coin) => coin.source && coin.source !== "CoinGecko");
    return { coins, hasMore: !limited && coins.length === 50, limited };
  });
export const searchTokens = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ query: z.string().trim().min(2).max(60) }).parse(input))
  .handler(async ({ data }) => {
    const query = data.query.toLowerCase();
    const matches = (await (await provider()).catalog()).filter((token) =>
      [token.id, token.symbol, token.name].some((field) => field.toLowerCase().includes(query)),
    );
    matches.sort(
      (a, b) =>
        Number(b.symbol.toLowerCase() === query || b.name.toLowerCase() === query) -
          Number(a.symbol.toLowerCase() === query || a.name.toLowerCase() === query) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
    return { tokens: matches.slice(0, 20), hasMore: matches.length > 20 };
  });
export const getToken = createServerFn({ method: "GET" })
  .validator((input: unknown) => tokenInputSchema.parse(input))
  .handler(async ({ data }) => {
    const api = await provider();
    const { readTokenDetail } = await import("./token-detail.server");
    return readTokenDetail(api, data.tokenId);
  });
export const getTokenChart = createServerFn({ method: "GET" })
  .validator((input: unknown) => chartInputSchema.parse(input))
  .handler(async ({ data }) =>
    (await import("./market-data.server")).chartProvider.chart(data.tokenId, data.days),
  );
export const getThesisMarket = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ thesisId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const result = await publicClient()
      .from("theses")
      .select(
        "id,author_id,market_identity,market_baseline,market_token_id,asset,ticker,target_price,target,position,created_at,expires_at",
      )
      .eq("id", data.thesisId)
      .eq("is_demo", false)
      .maybeSingle();
    if (result.error)
      throw new Error("Could not load this thesis for price tracking. Please retry.");
    if (!result.data) return null;
    const row = result.data;
    const api = await provider();
    const { readThesisPrices } = await import("./token-detail.server");
    let prices;
    if (row.market_identity) {
      const { onchainSchema } = await import("./onchain-input");
      const ref = onchainSchema.parse(row.market_identity);
      try {
        const quote = await (await import("./onchain-market.server")).onchainProvider.snapshot(ref);
        prices = sameToken(quote, row.asset, row.ticker)
          ? { token: quote, quote }
          : { token: null, quote: null };
      } catch {
        prices = {
          token: {
            id: `${ref.network}:${ref.address}`,
            name: row.asset,
            symbol: row.ticker,
            onchain: ref,
          },
          quote: null,
        };
      }
    } else prices = await readThesisPrices(api, row);
    const baseline = prices.token
      ? (await import("./market-baseline.server")).verifyBaseline(
          row.market_baseline,
          row,
          prices.token.id,
        )
      : null;
    return { thesis: row, ...prices, baseline };
  });
async function readTokenTheses(data: { tokenId: string; page: number }, viewerId?: string) {
  const { publicClient } = await import("./thesis-db.server");
  const { enrich } = await import("./thesis-db.functions");
  const token = (await (await provider()).catalog()).find((coin) => coin.id === data.tokenId);
  if (!token) return { theses: [], hasMore: false };
  // Only explicit IDs: never infer a feed membership from an ambiguous ticker.
  const { readRankedTheses } = await import("./ranked-theses.server");
  const result = await readRankedTheses(publicClient(), data, viewerId);
  const rows = result.rows
    .slice(0, 20)
    .filter((row) => resolveToken([token], row.asset, row.ticker, row.market_token_id));
  return { theses: await enrich(rows), hasMore: result.hasMore };
}
export const listTokenTheses = createServerFn({ method: "GET" })
  .validator((input: unknown) => tokenInputSchema.merge(marketPageSchema).parse(input))
  .handler(({ data }) => readTokenTheses(data));
export const listFollowedTokenTheses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => tokenInputSchema.merge(marketPageSchema).parse(input))
  .handler(({ data, context }) => readTokenTheses(data, context.userId));
export const watchStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => tokenInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const result = await context.supabase
      .from("token_watchlist")
      .select("token_id")
      .eq("user_id", context.userId)
      .eq("token_id", data.tokenId)
      .maybeSingle();
    if (result.error) throw new Error("Could not load your watchlist. Please retry.");
    return !!result.data;
  });
export const setWatching = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => tokenInputSchema.extend({ watching: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    if (
      data.watching &&
      !(await (await provider()).catalog()).some((token) => token.id === data.tokenId)
    )
      throw new Error("This token is not in the market directory.");
    const result = data.watching
      ? await context.supabase
          .from("token_watchlist")
          .upsert(
            { user_id: context.userId, token_id: data.tokenId },
            { onConflict: "user_id,token_id", ignoreDuplicates: true },
          )
      : await context.supabase
          .from("token_watchlist")
          .delete()
          .eq("user_id", context.userId)
          .eq("token_id", data.tokenId);
    if (result.error) throw new Error("Could not save your watchlist change. Please retry.");
    return { watching: data.watching };
  });
export const getWatchlist = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => marketPageSchema.parse(input))
  .handler(async ({ data, context }) => {
    const result = await context.supabase
      .from("token_watchlist")
      .select("token_id,created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .order("token_id")
      .range(data.page * 20, data.page * 20 + 20);
    if (result.error) throw new Error("Could not load your watchlist. Please retry.");
    const rows = (result.data ?? []).slice(0, 20);
    try {
      const quotes = await (await provider()).quotes(rows.map((row) => row.token_id));
      return {
        rows: rows.map((row) => ({
          ...row,
          quote: quotes.find((coin) => coin.id === row.token_id) ?? null,
        })),
        hasMore: (result.data?.length ?? 0) > 20,
        quoteError: null as string | null,
      };
    } catch {
      return {
        rows: rows.map((row) => ({ ...row, quote: null })),
        hasMore: (result.data?.length ?? 0) > 20,
        quoteError: "Market quotes are unavailable. Your saved tokens are still here.",
      };
    }
  });

export const searchOnchainTokens = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ query: z.string().trim().min(2).max(64) }).parse(input))
  .handler(async ({ data }) => ({
    tokens: await (await import("./onchain-market.server")).onchainProvider.search(data.query),
    hasMore: false,
  }));
export const getOnchainChart = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        network: z.string(),
        address: z.string(),
        days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { onchainSchema } = await import("./onchain-input");
    return (await import("./onchain-market.server")).onchainProvider.chart(
      onchainSchema.parse({ network: data.network, address: data.address }),
      data.days,
    );
  });
export const getOnchainToken = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z.object({ network: z.string(), address: z.string() }).parse(input),
  )
  .handler(async ({ data }) => {
    const { onchainSchema } = await import("./onchain-input");
    return (await import("./onchain-market.server")).onchainProvider.snapshot(
      onchainSchema.parse(data),
    );
  });
async function onchainTheses(
  data: { network: string; address: string; page: number },
  viewerId?: string,
) {
  const { onchainSchema } = await import("./onchain-input");
  const { publicClient } = await import("./thesis-db.server");
  const { readRankedTheses } = await import("./ranked-theses.server");
  const { enrich } = await import("./thesis-db.functions");
  const result = await readRankedTheses(
    publicClient(),
    {
      page: data.page,
      onchain: onchainSchema.parse({ network: data.network, address: data.address }),
    },
    viewerId,
  );
  return { theses: await enrich(result.rows), hasMore: result.hasMore };
}
const onchainFeedInput = z.object({
  network: z.string(),
  address: z.string(),
  page: z.number().int().min(0).max(100),
});
export const listOnchainTheses = createServerFn({ method: "GET" })
  .validator((input: unknown) => onchainFeedInput.parse(input))
  .handler(({ data }) => onchainTheses(data));
export const listFollowedOnchainTheses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => onchainFeedInput.parse(input))
  .handler(({ data, context }) => onchainTheses(data, context.userId));
