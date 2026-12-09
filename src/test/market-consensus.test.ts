// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aggregateMarketConsensus,
  consensusInputSchema,
  type ConsensusRow,
} from "@/lib/market-consensus";

const now = new Date("2026-12-10T00:00:00Z");
const identity = { kind: "coin", tokenId: "solana" } as const;
function row(id: string, patch: Partial<ConsensusRow> = {}): ConsensusRow {
  return {
    id,
    slug: `thesis-${id}`,
    author_id: id,
    headline: "Research",
    position: "Bullish",
    conviction: 8,
    created_at: "2026-12-09T00:00:00Z",
    expires_at: "2026-12-20T00:00:00Z",
    resolved_at: null,
    status: "published",
    is_demo: false,
    market_token_id: "solana",
    market_identity: null,
    ...patch,
  };
}
const aggregate = (rows: ConsensusRow[]) => aggregateMarketConsensus(rows, identity, now);

describe("Market Consensus policy", () => {
  it("counts authors equally rather than posts or conviction", () => {
    const rows = Array.from({ length: 6 }, (_, i) => row(`bull-${i}`, { conviction: 10 }));
    rows.push(
      ...Array.from({ length: 4 }, (_, i) =>
        row(`bear-${i}`, { position: "Bearish", conviction: 1 }),
      ),
    );
    rows.push(
      row("duplicate", {
        author_id: "bull-0",
        created_at: "2026-12-08T00:00:00Z",
      }),
    );
    expect(aggregate(rows)).toMatchObject({
      authors: 10,
      label: "Bullish lean",
      bullish: { count: 6, share: 60, conviction: 10 },
      bearish: { count: 4, share: 40, conviction: 1 },
    });
  });
  it("uses the latest opposite opinion without reviving an older opinion when it ends", () => {
    const old = row("a", {
      author_id: "same",
      created_at: "2026-12-08T00:00:00Z",
    });
    const latest = row("b", { author_id: "same", position: "Bearish" });
    expect(aggregate([old, latest]).bearish.count).toBe(1);
    for (const patch of [
      { status: "resolved" },
      { resolved_at: now.toISOString() },
      { expires_at: now.toISOString() },
      { headline: "TEST ONLY: Paid automatic settlement verification" },
    ])
      expect(aggregate([old, { ...latest, ...patch }]).authors).toBe(0);
  });
  it("uses deterministic ID ordering for tied publication times", () => {
    const a = row("a", { author_id: "same" });
    const b = row("b", { author_id: "same", position: "Bearish" });
    expect(aggregate([a, b])).toEqual(aggregate([b, a]));
    expect(aggregate([a, b]).bearish.count).toBe(1);
  });
  it("excludes demos, reserved test headings, drafts, invalid dates and non-open records", () => {
    const patches: Partial<ConsensusRow>[] = [
      { is_demo: true },
      { headline: "test only: technical check" },
      { headline: "TEST THESIS 4" },
      { status: "draft" },
      { created_at: "invalid" },
      { expires_at: null },
      { expires_at: "invalid" },
      { resolved_at: now.toISOString() },
      { position: "Unknown" },
    ];
    expect(aggregate(patches.map((patch, i) => row(String(i), patch))).authors).toBe(0);
    expect(
      aggregate([row("valid", { headline: "Testing the liquidity hypothesis" })]).authors,
    ).toBe(1);
  });
  it("uses the exact rolling 30-day window and excludes future records", () => {
    expect(
      aggregate([
        row("edge", { created_at: "2026-11-10T00:00:00Z" }),
        row("older", { created_at: "2026-11-09T23:59:59.999Z" }),
        row("future", { created_at: "2026-12-10T00:00:00.001Z" }),
      ]).authors,
    ).toBe(1);
  });
  it("does not conflate ticker matches, catalog IDs or contract networks", () => {
    const address = "0x" + "a".repeat(40);
    expect(
      aggregate([
        row("other", { market_token_id: "different-sol" }),
        row("contract", {
          market_token_id: null,
          market_identity: { network: "base", address },
        }),
      ]).authors,
    ).toBe(0);
    const input = consensusInputSchema.parse({
      kind: "onchain",
      onchain: {
        network: "base",
        address: address.toUpperCase().replace("0X", "0x"),
      },
    });
    const result = aggregateMarketConsensus(
      [
        row("yes", {
          market_token_id: null,
          market_identity: { network: "base", address },
        }),
        row("no", {
          market_token_id: null,
          market_identity: { network: "ethereum", address },
        }),
      ],
      input,
      now,
    );
    expect(result.authors).toBe(1);
  });
  it("keeps Solana addresses case sensitive", () => {
    const address = "So11111111111111111111111111111111111111112";
    const result = aggregateMarketConsensus(
      [
        row("no", {
          market_token_id: null,
          market_identity: {
            network: "solana",
            address: address.replace("So", "so"),
          },
        }),
      ],
      { kind: "onchain", onchain: { network: "solana", address } },
      now,
    );
    expect(result.authors).toBe(0);
  });
  it("keeps missing conviction out of the average without removing the vote", () => {
    expect(
      aggregate([
        row("a", { conviction: null }),
        row("b", { conviction: 7 }),
        row("c", { conviction: 99 }),
      ]),
    ).toMatchObject({
      authors: 3,
      bullish: { conviction: 7, convictionScores: 1 },
      bearish: { conviction: null },
    });
  });
  it("applies a seven-day half-life only to the separate recency metric", () => {
    const result = aggregate([
      row("new", { created_at: now.toISOString() }),
      row("old", { position: "Bearish", created_at: "2026-12-03T00:00:00Z" }),
    ]);
    expect(result.bullish.share).toBe(50);
    expect(result.recent).toEqual({ bullishShare: 67, authors7d: 2 });
  });
  it("shows no consensus without invented neutral percentages", () => {
    expect(aggregate([])).toMatchObject({
      authors: 0,
      label: "No active consensus",
      bullish: { share: null, conviction: null },
      bearish: { share: null },
      recent: { bullishShare: null },
    });
  });
  it("uses exact ratios for labels, complementary rounded percentages and sample limits", () => {
    expect(aggregate([row("a")]).label).toBe("Limited participation");
    const rows = Array.from({ length: 7 }, (_, i) =>
      row(String(i), { position: i < 3 ? "Bullish" : "Bearish" }),
    );
    expect(aggregate(rows)).toMatchObject({
      label: "Mixed outlook",
      bullish: { share: 43 },
      bearish: { share: 57 },
    });
    expect(
      aggregate(rows.map((r, i) => ({ ...r, position: i < 2 ? "Bullish" : "Bearish" }))).label,
    ).toBe("Bearish lean");
  });
  it("returns no protected or weighting fields even when present on input", () => {
    const paid = {
      ...row("paid"),
      access_type: "premium",
      reasoning: "protected",
      target: 999,
      followers: 100000,
      accuracy: 100,
    };
    const result = aggregate([paid]);
    expect(result.authors).toBe(1);
    const response = JSON.stringify(result);
    for (const text of ["protected", "target", "followers", "accuracy", "author_id", "access_type"])
      expect(response).not.toContain(text);
  });
});
