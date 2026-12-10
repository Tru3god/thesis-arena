import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { ThesisRow } from "./thesis-db.server";

type RankedRow = ThesisRow & {
  thesis_comments: { count: number }[];
  thesis_updates: { count: number }[];
};
export type ThesisSelection = {
  page: number;
  ticker?: string;
  tokenId?: string;
  onchain?: import("./onchain-input").OnchainRef;
  position?: string;
  search?: string;
};

/** Page the complete followed-author group before the other-author group. */
export async function readRankedTheses(
  client: SupabaseClient<Database>,
  filters: ThesisSelection,
  viewerId?: string,
) {
  function query(group?: "followed" | "other", countOnly = false) {
    // Empty embeds filter rows without returning follower identities or changing row cardinality.
    const select =
      "*, thesis_comments(count), thesis_updates(count)" +
      (group
        ? ",author:profiles!thesis_arch_author_fk!inner(followed:profile_follows!profile_follows_following_id_fkey())"
        : "");
    let request = client
      .from("theses")
      .select(select, countOnly ? { count: "exact", head: true } : {})
      .eq("is_demo", false)
      .is("archived_at", null)
      .in("status", ["published", "resolved"]);
    if (filters.ticker) request = request.eq("ticker", filters.ticker);
    if (filters.onchain)
      request = request
        .eq("market_identity->>network", filters.onchain.network)
        .eq("market_identity->>address", filters.onchain.address);
    if (filters.tokenId)
      request = request.eq("market_token_id", filters.tokenId);
    if (filters.position && filters.position !== "All")
      request = request.eq("position", filters.position);
    if (filters.search) {
      const pattern = `%${filters.search.replaceAll("_", "\\_")}%`;
      request = request.or(
        ["asset", "ticker", "headline", "reasoning"]
          .map((column) => `${column}.ilike.${pattern}`)
          .join(","),
      );
    }
    if (group)
      request = request
        .eq("author.followed.follower_id", viewerId!)
        .filter(
          "author.followed",
          group === "followed" ? "not.is" : "is",
          "null",
        );
    return request
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
  }
  async function page(
    group: "followed" | "other" | undefined,
    offset: number,
    size: number,
  ) {
    const result = await query(group).range(offset, offset + size - 1);
    if (result.error)
      throw new Error("Could not load published theses. Please retry.");
    return (result.data ?? []) as unknown as RankedRow[];
  }
  const start = filters.page * 20;
  let rows: RankedRow[];
  if (!viewerId) rows = await page(undefined, start, 21);
  else {
    const count = await query("followed", true);
    if (count.error || count.count === null)
      throw new Error("Could not load followed authors' theses. Please retry.");
    const remaining = Math.max(0, count.count - start);
    rows = remaining
      ? await page("followed", start, Math.min(21, remaining))
      : [];
    if (rows.length < 21)
      rows.push(
        ...(await page(
          "other",
          Math.max(0, start - count.count),
          21 - rows.length,
        )),
      );
  }
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
