import { beforeEach, expect, it, vi } from "vitest";
import { enrich } from "@/lib/thesis-db.functions";
const state = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = { validator: () => chain, middleware: () => chain, handler: () => vi.fn() };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/thesis-db.server", () => ({
  publicClient: () => ({ rpc: state.rpc }),
  mapThesis: (row: { id: string }) => ({ id: row.id, uuid: row.id }),
}));
const rows = (size: number) =>
  Array.from({ length: size }, (_, i) => ({
    id: `id-${i}`,
    author_id: null,
    author_name: "Author",
    thesis_comments: [],
    thesis_updates: [],
  })) as unknown as Parameters<typeof enrich>[0];
beforeEach(() => {
  state.rpc.mockReset();
});
it("loads public view counts in bounded batches for every centrally enriched feed", async () => {
  state.rpc.mockImplementation(async (name, args) => ({
    error: null,
    data:
      name === "thesis_vote_totals"
        ? []
        : args._thesis_ids.map((id: string) => ({ thesis_id: id, views: id === "id-0" ? 0 : 12 })),
  }));
  const feed = await enrich(rows(201));
  expect(feed[0]?.viewCount).toBe(0);
  expect(feed[200]?.viewCount).toBe(12);
  const calls = state.rpc.mock.calls.filter(([name]) => name === "thesis_view_totals");
  expect(calls.map(([, args]) => args._thesis_ids.length)).toEqual([100, 100, 1]);
});
it("does not take down a feed or fabricate zeros when analytics is missing or malformed", async () => {
  state.rpc.mockImplementation(async (name) => ({
    error: name === "thesis_view_totals" ? new Error("missing migration") : null,
    data: [],
  }));
  expect((await enrich(rows(1)))[0]?.viewCount).toBeNull();
  state.rpc.mockResolvedValue({ error: null, data: [{ thesis_id: "id-0", views: "not-a-count" }] });
  expect((await enrich(rows(1)))[0]?.viewCount).toBeNull();
});
