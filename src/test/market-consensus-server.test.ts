// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  readMarketConsensus,
  CONSENSUS_COLUMNS,
} from "@/lib/market-consensus.server";

function mock(results: unknown[]) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const name of [
    "from",
    "select",
    "eq",
    "is",
    "in",
    "gte",
    "lte",
    "order",
  ])
    chain[name] = vi.fn(() => chain);
  chain["range"] = vi.fn();
  for (const result of results) chain["range"].mockResolvedValueOnce(result);
  return { client: chain as unknown as SupabaseClient<Database>, chain };
}
const now = new Date("2026-12-10T00:00:00Z");
const input = { kind: "coin", tokenId: "solana" } as const;
describe("public consensus reads", () => {
  it("queries only allowlisted public columns and exact identity, including ended records for latest-author selection", async () => {
    const { client, chain } = mock([{ data: [], count: 0, error: null }]);
    expect((await readMarketConsensus(client, input, now)).authors).toBe(0);
    expect(chain["select"]).toHaveBeenCalledWith(CONSENSUS_COLUMNS, {
      count: "exact",
    });
    for (const forbidden of [
      "reasoning",
      "target",
      "invalidation",
      "evidence",
      "*",
    ])
      expect(CONSENSUS_COLUMNS).not.toContain(forbidden);
    expect(chain["in"]).toHaveBeenCalledWith("status", [
      "published",
      "resolved",
    ]);
    expect(chain["eq"]).toHaveBeenCalledWith("market_token_id", "solana");
    expect(chain["is"]).toHaveBeenCalledWith("market_identity", null);
    expect(chain["is"]).toHaveBeenCalledWith("archived_at", null);
    expect(chain["gte"]).toHaveBeenCalledWith(
      "created_at",
      "2026-11-10T00:00:00.000Z",
    );
    expect(chain["lte"]).toHaveBeenCalledWith("created_at", now.toISOString());
    expect(chain["eq"]).not.toHaveBeenCalledWith("status", "published");
  });
  it("uses normalized network/address filters rather than ticker filters", async () => {
    const { client, chain } = mock([{ data: [], count: 0, error: null }]);
    await readMarketConsensus(
      client,
      {
        kind: "onchain",
        onchain: { network: "base", address: "0x" + "A".repeat(40) },
      },
      now,
    );
    expect(chain["eq"]).toHaveBeenCalledWith(
      "market_identity->>address",
      "0x" + "a".repeat(40),
    );
    expect(chain["eq"]).toHaveBeenCalledWith(
      "market_identity->>network",
      "base",
    );
    expect(chain["is"]).toHaveBeenCalledWith("market_token_id", null);
  });
  it.each([
    { data: [], count: null, error: null },
    { data: [], count: 10001, error: null },
    { data: [], count: 0, error: { message: "private database error" } },
    { data: [], count: 3, error: null },
  ])(
    "rejects errors, truncation or oversized scans rather than showing an inaccurate split",
    async (result) => {
      const { client } = mock([result]);
      await expect(readMarketConsensus(client, input, now)).rejects.toThrow(
        /unavailable|completely/,
      );
    },
  );
  it("loads all pages before aggregation and fails closed when the count changes", async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({
      id: String(i),
      slug: String(i),
      author_id: String(i),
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
    }));
    const { client, chain } = mock([
      { data: rows, count: 501, error: null },
      {
        data: [{ ...rows[0], id: "last", author_id: "last" }],
        count: 501,
        error: null,
      },
    ]);
    expect((await readMarketConsensus(client, input, now)).authors).toBe(501);
    expect(chain["range"]).toHaveBeenNthCalledWith(2, 500, 999);
    const changed = mock([
      { data: rows, count: 501, error: null },
      { data: [], count: 500, error: null },
    ]);
    await expect(
      readMarketConsensus(changed.client, input, now),
    ).rejects.toThrow("unavailable");
  });
});
