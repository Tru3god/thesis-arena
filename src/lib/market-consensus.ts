import { z } from "zod";
import { tokenIdSchema } from "./market-input";
import { marketKey, onchainSchema } from "./onchain-input";

export const consensusInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("coin"), tokenId: tokenIdSchema }).strict(),
  z.object({ kind: z.literal("onchain"), onchain: onchainSchema }).strict(),
]);
export type ConsensusIdentity = z.infer<typeof consensusInputSchema>;
export const CONSENSUS_WINDOW_MS = 30 * 86400_000;
const WEEK_MS = 7 * 86400_000;

/** Public columns only. Never load protected research to calculate sentiment. */
export type ConsensusRow = {
  id: string;
  slug: string;
  author_id: string;
  headline: string;
  position: string;
  conviction: number | null;
  created_at: string;
  expires_at: string | null;
  resolved_at: string | null;
  status: string;
  is_demo: boolean;
  market_token_id: string | null;
  market_identity: unknown;
};
export function consensusIdentityKey(identity: ConsensusIdentity) {
  return identity.kind === "coin"
    ? `coin:${identity.tokenId}`
    : `onchain:${marketKey(identity.onchain)}`;
}
function matches(row: ConsensusRow, identity: ConsensusIdentity) {
  if (identity.kind === "coin")
    return row.market_token_id === identity.tokenId && row.market_identity === null;
  const ref = onchainSchema.safeParse(row.market_identity);
  return (
    row.market_token_id === null &&
    ref.success &&
    marketKey(ref.data) === marketKey(identity.onchain)
  );
}
// Reserved test headings cover existing technical test records; ordinary titles
// containing "test" are not silently discarded. is_demo is the explicit marker.
export function isConsensusTestHeadline(headline: string) {
  return /^(?:TEST ONLY\s*:|TEST THESIS(?:\s|$))/i.test(headline.trim());
}

export function aggregateMarketConsensus(
  rows: readonly ConsensusRow[],
  input: ConsensusIdentity,
  now = new Date(),
) {
  const identity = consensusInputSchema.parse(input);
  const asOf = now.getTime();
  if (!Number.isFinite(asOf)) throw new Error("Invalid consensus timestamp");
  const since = asOf - CONSENSUS_WINDOW_MS;
  const latest = new Map<string, ConsensusRow>();
  for (const row of rows) {
    const published = Date.parse(row.created_at);
    if (
      !row.author_id ||
      row.is_demo ||
      !["published", "resolved"].includes(row.status) ||
      !Number.isFinite(published) ||
      published < since ||
      published > asOf ||
      !matches(row, identity)
    )
      continue;
    const prior = latest.get(row.author_id);
    if (
      !prior ||
      published > Date.parse(prior.created_at) ||
      (published === Date.parse(prior.created_at) && row.id > prior.id)
    )
      latest.set(row.author_id, row);
  }
  const selected = [...latest.values()]
    .filter(
      (row) =>
        row.status === "published" &&
        !row.resolved_at &&
        row.expires_at !== null &&
        Date.parse(row.expires_at) > asOf &&
        ["Bullish", "Bearish"].includes(row.position) &&
        !isConsensusTestHeadline(row.headline),
    )
    .sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id),
    );
  const bullish = selected.filter((row) => row.position === "Bullish");
  const bearish = selected.filter((row) => row.position === "Bearish");
  const authors = selected.length;
  const bullishShare = authors ? Math.round((bullish.length / authors) * 100) : null;
  function conviction(group: ConsensusRow[]) {
    const scores = group
      .map((row) => row.conviction)
      .filter((n): n is number => n !== null && Number.isFinite(n) && n >= 1 && n <= 10);
    return {
      conviction: scores.length
        ? Math.round((scores.reduce((sum, n) => sum + n, 0) / scores.length) * 10) / 10
        : null,
      convictionScores: scores.length,
    };
  }
  const weight = (row: ConsensusRow) => 2 ** (-(asOf - Date.parse(row.created_at)) / WEEK_MS);
  const totalWeight = selected.reduce((sum, row) => sum + weight(row), 0);
  return {
    identityKey: consensusIdentityKey(identity),
    asOf: now.toISOString(),
    windowStart: new Date(since).toISOString(),
    authors,
    label: !authors
      ? "No active consensus"
      : authors < 5
        ? "Limited participation"
        : bullish.length / authors >= 0.6
          ? "Bullish lean"
          : bullish.length / authors <= 0.4
            ? "Bearish lean"
            : "Mixed outlook",
    bullish: {
      count: bullish.length,
      share: bullishShare,
      ...conviction(bullish),
    },
    bearish: {
      count: bearish.length,
      share: bullishShare === null ? null : 100 - bullishShare,
      ...conviction(bearish),
    },
    recent: {
      bullishShare: totalWeight
        ? Math.round((bullish.reduce((sum, row) => sum + weight(row), 0) / totalWeight) * 100)
        : null,
      authors7d: selected.filter((row) => Date.parse(row.created_at) >= asOf - WEEK_MS).length,
    },
    contributors: selected.map((row) => ({
      slug: row.slug,
      headline: row.headline,
      position: row.position,
    })),
  };
}
export type MarketConsensus = ReturnType<typeof aggregateMarketConsensus>;
