import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import { readThesisPage } from "@/lib/thesis-feed.server";
import { feedInputSchema, FEED_PAGE_SIZE } from "@/lib/feed-input";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { QueryClient } from "@tanstack/react-query";
let clientSequence = 0;
function client(rows: unknown[], status = 200) {
  const requests: URL[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    requests.push(
      new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      ),
    );
    return new Response(
      JSON.stringify(
        status === 200 ? rows : { message: "database unavailable" },
      ),
      { status, headers: { "content-type": "application/json" } },
    );
  });
  const db = createClient<Database>(
    "https://example.supabase.co",
    "public-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        storageKey: `feed-test-${++clientSequence}`,
      },
      global: { fetch: fetcher },
    },
  );
  return { db, requests, fetcher };
}
describe("Database feed reads", () => {
  it("requests a stable, newest-first page with database filters and one extra row", async () => {
    const records = Array.from({ length: 21 }, (_, i) => ({ id: `row-${i}` }));
    const c = client(records);
    const result = await readThesisPage(
      c.db,
      feedInputSchema.parse({ page: 3, position: "Bearish", ticker: " btc " }),
    );
    expect(result.rows).toHaveLength(FEED_PAGE_SIZE);
    expect(result.hasMore).toBe(true);
    const params = c.requests[0]!.searchParams;
    expect(params.get("offset")).toBe("60");
    expect(params.get("limit")).toBe("21");
    expect(params.get("position")).toBe("eq.Bearish");
    expect(params.get("ticker")).toBe("eq.BTC");
    expect(params.get("is_demo")).toBe("eq.false");
    expect(params.get("archived_at")).toBe("is.null");
    expect(params.get("status")).toBe("in.(published,resolved)");
    expect(params.get("order")).toBe("created_at.desc,id.desc");
    expect(params.get("select")).toContain("thesis_comments(count)");
  });
  it("does not invent results on a read failure", async () => {
    const c = client([], 400);
    await expect(
      readThesisPage(c.db, feedInputSchema.parse({})),
    ).rejects.toThrow("Could not load");
  });
  it("escapes literal search underscores and rejects query syntax", async () => {
    const c = client([]);
    await readThesisPage(c.db, feedInputSchema.parse({ search: "a_b" }));
    expect(c.requests[0]!.searchParams.get("or")).toContain("%a\\_b%");
    for (const search of ["x),is_demo.eq.true", "x%", "a".repeat(101)])
      expect(feedInputSchema.safeParse({ search }).success).toBe(false);
  });
  it("refreshes every public representation and the saved feed after writes", async () => {
    const c = new QueryClient();
    const invalidate = vi.spyOn(c, "invalidateQueries");
    await refreshThesisData(c);
    expect(invalidate.mock.calls.map(([args]) => args?.queryKey?.[0])).toEqual(
      expect.arrayContaining([
        "theses",
        "thesis",
        "profile-theses",
        "public-profile",
        "discovery",
        "saved-theses",
      ]),
    );
  });
});
