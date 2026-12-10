import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import { readRankedTheses } from "@/lib/ranked-theses.server";

function fixture(followedCount: number, otherCount: number, fail = "") {
  const requests: URL[] = [];
  const followed = Array.from({ length: followedCount }, (_, i) => ({
    id: `followed-${i}`,
  }));
  const other = Array.from({ length: otherCount }, (_, i) => ({
    id: `other-${i}`,
  }));
  const client = createClient<Database>(
    "https://fixture.supabase.co",
    "public-key",
    {
      auth: { persistSession: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          requests.push(url);
          const group = url.searchParams.get("author.followed");
          const isCount = init?.method === "HEAD";
          if (fail === (isCount ? "count" : "rows"))
            return Response.json({ message: "offline" }, { status: 500 });
          const rows =
            group === "not.is.null"
              ? followed
              : group === "is.null"
                ? other
                : [...other, ...followed];
          if (isCount)
            return new Response(null, {
              headers: { "content-range": `0-0/${rows.length}` },
            });
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const limit = Number(url.searchParams.get("limit"));
          return Response.json(rows.slice(offset, offset + limit));
        },
      },
    },
  );
  return { client, requests };
}
const viewer = "11111111-1111-4111-8111-111111111111";
describe("followed-author thesis ranking with the real Supabase query builder", () => {
  it("places all followed-author records before others across three pages", async () => {
    const { client, requests } = fixture(25, 20);
    const ids: string[] = [];
    for (let page = 0; page < 3; page++) {
      const result = await readRankedTheses(
        client,
        { page, ticker: "BTC", position: "Bullish" },
        viewer,
      );
      expect(result.hasMore).toBe(page < 2);
      ids.push(...result.rows.map((row) => row.id));
    }
    expect(ids).toEqual([
      ...Array.from({ length: 25 }, (_, i) => `followed-${i}`),
      ...Array.from({ length: 20 }, (_, i) => `other-${i}`),
    ]);
    expect(new Set(ids).size).toBe(45);
    for (const url of requests) {
      expect(url.searchParams.get("ticker")).toBe("eq.BTC");
      expect(url.searchParams.get("position")).toBe("eq.Bullish");
      expect(url.searchParams.get("is_demo")).toBe("eq.false");
      expect(url.searchParams.get("archived_at")).toBe("is.null");
      expect(url.searchParams.get("status")).toBe("in.(published,resolved)");
      expect(url.searchParams.get("order")).toBe("created_at.desc,id.desc");
      expect(url.searchParams.get("author.followed.follower_id")).toBe(
        `eq.${viewer}`,
      );
      expect(url.searchParams.get("select")).toContain(
        "profiles!thesis_arch_author_fk!inner",
      );
    }
  });
  it.each([0, 20, 21, 40])(
    "handles exact page boundaries with %i followed records",
    async (count) => {
      const { client } = fixture(count, 3);
      const ids: string[] = [];
      for (let page = 0; page < Math.ceil((count + 3) / 20); page++) {
        const result = await readRankedTheses(
          client,
          { page, tokenId: "bitcoin" },
          viewer,
        );
        ids.push(...result.rows.map((row) => row.id));
        expect(result.hasMore).toBe((page + 1) * 20 < count + 3);
      }
      expect(ids).toHaveLength(count + 3);
      expect(new Set(ids).size).toBe(count + 3);
      expect(ids.slice(count)).toEqual(["other-0", "other-1", "other-2"]);
    },
  );
  it("keeps public results chronological and token identity exact", async () => {
    const { client, requests } = fixture(2, 2);
    expect(
      (
        await readRankedTheses(client, { page: 0, tokenId: "bitcoin" })
      ).rows.map((row) => row.id),
    ).toEqual(["other-0", "other-1", "followed-0", "followed-1"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.searchParams.get("market_token_id")).toBe("eq.bitcoin");
    expect(requests[0]!.searchParams.has("author.followed")).toBe(false);
  });
  it("returns real empty pages and propagates ranking or row failures", async () => {
    expect(
      await readRankedTheses(fixture(0, 0).client, { page: 0 }, viewer),
    ).toEqual({
      rows: [],
      hasMore: false,
    });
    for (const fail of ["count", "rows"])
      await expect(
        readRankedTheses(fixture(2, 2, fail).client, { page: 0 }, viewer),
      ).rejects.toThrow("Could not load");
  });
});
