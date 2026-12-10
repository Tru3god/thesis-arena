import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { FEED_PAGE_SIZE, feedInputSchema, type FeedInput } from "./feed-input";
export async function readThesisPage(
  client: SupabaseClient<Database>,
  input: FeedInput,
) {
  const filters = feedInputSchema.parse(input);
  const start = filters.page * FEED_PAGE_SIZE;
  let query = client
    .from("theses")
    .select("*, thesis_comments(count), thesis_updates(count)")
    .eq("is_demo", false)
    .is("archived_at", null)
    .in("status", ["published", "resolved"]);
  if (filters.position !== "All")
    query = query.eq("position", filters.position);
  if (filters.ticker) query = query.eq("ticker", filters.ticker);
  if (filters.search) {
    // The validator excludes PostgREST expression delimiters; underscore is literal.
    const pattern = `%${filters.search.replaceAll("_", "\\_")}%`;
    query = query.or(
      ["asset", "ticker", "headline", "reasoning"]
        .map((column) => `${column}.ilike.${pattern}`)
        .join(","),
    );
  }
  const result = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(start, start + FEED_PAGE_SIZE);
  if (result.error)
    throw new Error("Could not load published theses. Please retry.");
  return {
    rows: (result.data ?? []).slice(0, FEED_PAGE_SIZE),
    hasMore: (result.data?.length ?? 0) > FEED_PAGE_SIZE,
  };
}
