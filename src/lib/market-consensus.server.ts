import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  aggregateMarketConsensus,
  consensusInputSchema,
  CONSENSUS_WINDOW_MS,
  type ConsensusIdentity,
  type ConsensusRow,
} from "./market-consensus";

export const CONSENSUS_COLUMNS =
  "id,slug,author_id,headline,position,conviction,created_at,expires_at,resolved_at,status,is_demo,market_token_id,market_identity";
const PAGE = 500;
const MAX_ROWS = 10000;

/** Always called with the session-less public client: RLS applies equally to all viewers. */
export async function readMarketConsensus(
  client: SupabaseClient<Database>,
  input: ConsensusIdentity,
  now = new Date(),
) {
  const identity = consensusInputSchema.parse(input);
  const asOf = now.toISOString();
  const since = new Date(now.getTime() - CONSENSUS_WINDOW_MS).toISOString();
  const rows: ConsensusRow[] = [];
  let expected: number | null = null;
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    let query = client
      .from("theses")
      .select(CONSENSUS_COLUMNS, { count: "exact" })
      .eq("is_demo", false)
      .is("archived_at", null)
      .in("status", ["published", "resolved"])
      .gte("created_at", since)
      .lte("created_at", asOf);
    if (identity.kind === "coin")
      query = query
        .eq("market_token_id", identity.tokenId)
        .is("market_identity", null);
    else
      query = query
        .is("market_token_id", null)
        .eq("market_identity->>network", identity.onchain.network)
        .eq("market_identity->>address", identity.onchain.address);
    const result = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE - 1);
    if (
      result.error ||
      result.count === null ||
      result.count > MAX_ROWS ||
      (expected !== null && result.count !== expected)
    )
      throw new Error("Market consensus is unavailable. Please retry.");
    expected = result.count;
    const page = (result.data ?? []) as unknown as ConsensusRow[];
    rows.push(...page);
    if (rows.length === expected) {
      if (new Set(rows.map((row) => row.id)).size !== rows.length)
        throw new Error(
          "Market consensus changed while loading. Please retry.",
        );
      return aggregateMarketConsensus(rows, identity, now);
    }
    // Never silently report a truncated result as the whole community.
    if (page.length !== PAGE)
      throw new Error(
        "Market consensus could not be loaded completely. Please retry.",
      );
  }
  throw new Error("Market consensus is unavailable. Please retry.");
}
