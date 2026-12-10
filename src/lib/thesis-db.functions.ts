import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import type { Thesis } from "./theses";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { feedInputSchema, publicRefresh, type FeedInput } from "./feed-input";
import { publicationInputSchema } from "./thesis-input";
import type { ThesisRow } from "./thesis-db.server";

const SELECT = "*, thesis_comments(count), thesis_updates(count)";
type CountRel = { count: number }[] | null;

export async function enrich(
  rows: (ThesisRow & { thesis_comments: CountRel; thesis_updates: CountRel })[],
): Promise<Thesis[]> {
  const { publicClient, mapThesis } = await import("./thesis-db.server");
  const sb = publicClient();
  const ids = rows.map((r) => r.id);
  const totals = new Map<string, { agree: number; disagree: number }>();
  if (ids.length) {
    const { data, error } = await sb.rpc("thesis_vote_totals", {
      _thesis_ids: ids,
    });
    if (error) throw new Error("Could not load vote counts.");
    for (const t of data ?? [])
      totals.set(t.thesis_id, {
        agree: Number(t.agree),
        disagree: Number(t.disagree),
      });
  }
  // Missing migration or transient analytics errors must not take the public feed down.
  const views = new Map<string, number>();
  for (let start = 0; start < ids.length; start += 100) {
    try {
      const result = await sb.rpc("thesis_view_totals", {
        _thesis_ids: ids.slice(start, start + 100),
      });
      if (!result.error)
        for (const item of result.data ?? []) {
          const count = Number(item.views);
          if (Number.isSafeInteger(count) && count >= 0)
            views.set(item.thesis_id, count);
        }
    } catch {
      /* Unavailable is distinct from a real zero. */
    }
  }
  const authors = [
    ...new Set(rows.flatMap((r) => (r.author_id ? [r.author_id] : []))),
  ];
  const profiles = authors.length
    ? await sb
        .from("profiles")
        .select("id,username,display_name,avatar_url")
        .in("id", authors)
    : null;
  if (profiles?.error) throw new Error("Could not load thesis authors.");
  const people = new Map((profiles?.data ?? []).map((p) => [p.id, p]));
  return rows.map((r) => ({
    ...mapThesis(r, {
      ...(totals.get(r.id) ?? { agree: 0, disagree: 0 }),
      comments: (r.thesis_comments as CountRel)?.[0]?.count ?? 0,
      updates: (r.thesis_updates as CountRel)?.[0]?.count ?? 0,
    }),
    author: r.author_id
      ? (people.get(r.author_id)?.display_name ?? r.author_name)
      : r.author_name,
    profileHandle: r.author_id ? people.get(r.author_id)?.username : undefined,
    viewCount: views.get(r.id) ?? null,
    avatarUrl: r.author_id ? people.get(r.author_id)?.avatar_url : undefined,
  }));
}

export const listThesisPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => feedInputSchema.parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const { readThesisPage } = await import("./thesis-feed.server");
    const result = await readThesisPage(publicClient(), data);
    return { theses: await enrich(result.rows), hasMore: result.hasMore };
  });
export const listFollowedThesisPage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => feedInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { readRankedTheses } = await import("./ranked-theses.server");
    const result = await readRankedTheses(
      context.supabase,
      data,
      context.userId,
    );
    return { theses: await enrich(result.rows), hasMore: result.hasMore };
  });
// Compatibility for callers that need the first page as an array.
export const listTheses = createServerFn({ method: "GET" }).handler(
  async () => {
    const result = await listThesisPage({ data: feedInputSchema.parse({}) });
    return result.theses;
  },
);

export type ThesisDetail = {
  thesis: Thesis;
  updates: { id: string; text: string; date: string }[];
  comments: {
    id: string;
    author: string;
    handle: string;
    text: string;
    date: string;
  }[];
  related: Thesis[];
};

export const publishThesis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => publicationInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { publishRecord } = await import("./thesis-publishing.server");
    return publishRecord(
      context.supabase,
      context.userId,
      data,
      data.publication_id,
    );
  });

export const listMyTheses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("theses")
      .select(SELECT)
      .eq("author_id", context.userId)
      .eq("is_demo", false)
      .is("archived_at", null)
      .order("created_at", { ascending: false });
    if (error) throw new Error("Could not load your published theses.");
    return enrich(data ?? []);
  });

export const getThesisDetail = createServerFn({ method: "GET" })
  .validator((d: unknown) =>
    z.object({ id: z.string().min(1).max(100) }).parse(d),
  )
  .handler(async ({ data }): Promise<ThesisDetail | null> => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const isUuid = z.string().uuid().safeParse(data.id).success;
    if (!isUuid && !/^[a-z0-9-]{3,80}$/.test(data.id)) return null;
    const { data: row, error } = await sb
      .from("theses")
      .select(SELECT)
      .eq(isUuid ? "id" : "slug", data.id)
      .eq("is_demo", false)
      .maybeSingle();
    if (error) throw new Error("Could not load this thesis right now.");
    if (!row) return null;
    const [updatesRes, commentsRes, relatedRes] = await Promise.all([
      sb
        .from("thesis_updates")
        .select("id, body, created_at")
        .eq("thesis_id", row.id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      sb
        .from("thesis_comments")
        .select("id, author_name, author_handle, body, created_at")
        .eq("thesis_id", row.id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      sb
        .from("theses")
        .select(SELECT)
        .eq("ticker", row.ticker)
        .neq("id", row.id)
        .eq("is_demo", false)
        .is("archived_at", null)
        .order("created_at", { ascending: false })
        .limit(3),
    ]);
    if (updatesRes.error || commentsRes.error || relatedRes.error)
      throw new Error("Could not load this thesis right now.");
    const [thesis, ...related] = await enrich([
      row,
      ...(relatedRes.data ?? []),
    ]);
    return {
      thesis: thesis!,
      related,
      updates: (updatesRes.data ?? []).map((u) => ({
        id: u.id,
        text: u.body,
        date: u.created_at,
      })),
      comments: (commentsRes.data ?? []).map((c) => ({
        id: c.id,
        author: c.author_name,
        handle: c.author_handle,
        text: c.body,
        date: c.created_at,
      })),
    };
  });

export const thesesQuery = () =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["theses"],
    queryFn: () => listTheses(),
  });
export const thesisDetailQuery = (id: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["thesis", id],
    queryFn: () => getThesisDetail({ data: { id } }),
  });
export const myThesesQuery = (userId: string) =>
  queryOptions({
    queryKey: ["my-theses", userId],
    queryFn: () => listMyTheses(),
  });

export const thesisPageQuery = (input: FeedInput, viewerId?: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["theses", "page", input, viewerId ?? "public"],
    queryFn: () =>
      viewerId && (input.ticker || input.search)
        ? listFollowedThesisPage({ data: input })
        : listThesisPage({ data: input }),
    gcTime: 0,
  });
