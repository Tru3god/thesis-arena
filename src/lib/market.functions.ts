import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { chartInputSchema, marketPageSchema, resolveToken, tokenInputSchema } from "./market-input";
const provider = async () => (await import("./market-data.server")).marketProvider;
export const getMarkets = createServerFn({ method: "GET" })
  .validator((input: unknown) => marketPageSchema.parse(input))
  .handler(async ({ data }) => {
    const coins = await (await provider()).quotes(undefined, data.page);
    return { coins, hasMore: coins.length === 50 };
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
    const token = (await api.catalog()).find((item) => item.id === data.tokenId);
    if (!token) return null;
    return { token, quote: (await api.quotes([token.id]))[0] ?? null };
  });
export const getTokenChart = createServerFn({ method: "GET" })
  .validator((input: unknown) => chartInputSchema.parse(input))
  .handler(async ({ data }) => (await provider()).chart(data.tokenId, data.days));
export const getThesisMarket = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ thesisId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const result = await publicClient()
      .from("theses")
      .select("market_token_id,asset,ticker,target_price,target,position,created_at,expires_at")
      .eq("id", data.thesisId)
      .eq("is_demo", false)
      .maybeSingle();
    if (result.error)
      throw new Error("Could not load this thesis for price tracking. Please retry.");
    if (!result.data) return null;
    const row = result.data;
    const api = await provider();
    const token = resolveToken(await api.catalog(), row.asset, row.ticker, row.market_token_id);
    return {
      thesis: row,
      token,
      quote: token ? ((await api.quotes([token.id]))[0] ?? null) : null,
    };
  });
export const listTokenTheses = createServerFn({ method: "GET" })
  .validator((input: unknown) => tokenInputSchema.merge(marketPageSchema).parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const { enrich } = await import("./thesis-db.functions");
    const token = (await (await provider()).catalog()).find((coin) => coin.id === data.tokenId);
    if (!token) return { theses: [], hasMore: false };
    // Only explicit IDs: never infer a feed membership from an ambiguous ticker.
    const result = await publicClient()
      .from("theses")
      .select("*, thesis_comments(count), thesis_updates(count)")
      .eq("market_token_id", data.tokenId)
      .eq("is_demo", false)
      .in("status", ["published", "resolved"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(data.page * 20, data.page * 20 + 20);
    if (result.error) throw new Error("Could not load theses for this token. Please retry.");
    const rows = (result.data ?? [])
      .slice(0, 20)
      .filter((row) => resolveToken([token], row.asset, row.ticker, row.market_token_id));
    return { theses: await enrich(rows), hasMore: (result.data?.length ?? 0) > 20 };
  });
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
