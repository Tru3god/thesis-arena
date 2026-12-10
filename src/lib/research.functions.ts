import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { publicRefresh } from "./feed-input";
import { enrich } from "./thesis-db.functions";
import {
  collectionInput,
  draftBodySchema,
  researchPage,
} from "./research-input";
const FIELDS = "*, thesis_comments(count), thesis_updates(count)";
const idSchema = z.object({ id: z.string().uuid() });
const pageSchema = z.object({
  page: z.number().int().min(0).max(10000).default(0),
});

export const portfolioSummary = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ userId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const [metrics, pin] = await Promise.all([
      sb.rpc("research_portfolio_metrics", { _user_id: data.userId }),
      sb
        .from("profile_featured_theses")
        .select("thesis_id")
        .eq("user_id", data.userId)
        .maybeSingle(),
    ]);
    if (metrics.error || pin.error || !metrics.data?.[0])
      throw new Error("Research dashboard could not load. Please retry.");
    let featured = null;
    if (pin.data) {
      const r = await sb
        .from("theses")
        .select(FIELDS)
        .eq("id", pin.data.thesis_id)
        .eq("author_id", data.userId)
        .eq("is_demo", false)
        .is("archived_at", null)
        .maybeSingle();
      if (r.error) throw new Error("Could not load featured research.");
      if (r.data) featured = (await enrich([r.data]))[0] ?? null;
    }
    return {
      views: Number(metrics.data[0].views),
      agrees: Number(metrics.data[0].agrees),
      featured,
    };
  });
export const setFeatured = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z.object({ thesisId: z.string().uuid().nullable() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const r = data.thesisId
      ? await context.supabase
          .from("profile_featured_theses")
          .upsert(
            { user_id: context.userId, thesis_id: data.thesisId },
            { onConflict: "user_id" },
          )
      : await context.supabase
          .from("profile_featured_theses")
          .delete()
          .eq("user_id", context.userId);
    if (r.error)
      throw new Error(
        "Could not change the featured thesis. Choose one of your own published theses.",
      );
  });
export const listLiked = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => pageSchema.parse(d))
  .handler(async ({ data, context }) => {
    const start = data.page * 20;
    const votes = await context.supabase
      .from("thesis_votes")
      .select("thesis_id,created_at")
      .eq("user_id", context.userId)
      .eq("side", "agree")
      .order("created_at", { ascending: false })
      .order("thesis_id", { ascending: false })
      .range(start, start + 20);
    if (votes.error) throw new Error("Could not load your liked research.");
    const ids = (votes.data ?? []).slice(0, 20).map((v) => v.thesis_id);
    if (!ids.length) return { theses: [], hasMore: false };
    const rows = await context.supabase
      .from("theses")
      .select(FIELDS)
      .in("id", ids)
      .eq("is_demo", false)
      .is("archived_at", null);
    if (rows.error) throw new Error("Could not load your liked research.");
    const items = await enrich(rows.data ?? []);
    return {
      theses: ids.flatMap((id) => items.filter((t) => t.uuid === id)),
      hasMore: (votes.data?.length ?? 0) > 20,
    };
  });
export const publicActivity = createServerFn({ method: "GET" })
  .validator((d: unknown) => researchPage.parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const r = await publicClient().rpc("research_activity", {
      _user_id: data.userId,
      _page: data.page,
    });
    if (r.error) throw new Error("Could not load research activity.");
    return {
      events: (r.data ?? []).slice(0, 20),
      hasMore: (r.data?.length ?? 0) > 20,
    };
  });
export const ownerActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => pageSchema.parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase.rpc("research_activity", {
      _user_id: context.userId,
      _include_private: true,
      _page: data.page,
    });
    if (r.error) throw new Error("Could not load your research activity.");
    return {
      events: (r.data ?? []).slice(0, 20),
      hasMore: (r.data?.length ?? 0) > 20,
    };
  });
export const listDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => pageSchema.parse(d))
  .handler(async ({ data, context }) => {
    const start = data.page * 20;
    const r = await context.supabase
      .from("thesis_drafts")
      .select("id,body,updated_at")
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + 20);
    if (r.error) throw new Error("Could not load your private drafts.");
    return {
      drafts: (r.data ?? [])
        .slice(0, 20)
        .map((d) => ({ ...d, body: draftBodySchema.parse(d.body) })),
      hasMore: (r.data?.length ?? 0) > 20,
    };
  });
export const getDraft = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => idSchema.parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase
      .from("thesis_drafts")
      .select("id,body")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (r.error) throw new Error("Could not load this draft.");
    if (!r.data) return null;
    return { id: r.data.id, body: draftBodySchema.parse(r.data.body) };
  });
export const saveDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    idSchema
      .extend({ ownerId: z.string().uuid(), body: draftBodySchema })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    if (data.ownerId !== context.userId)
      throw new Error(
        "Your account changed while saving. Reload before saving this draft.",
      );
    if (
      data.body.image_paths.some(
        (path) => !path.startsWith(`${context.userId}/${data.id}/`),
      )
    )
      throw new Error("Draft images must belong to this account and draft.");
    const published = await context.supabase
      .from("theses")
      .select("id")
      .eq("id", data.id)
      .maybeSingle();
    if (published.error)
      throw new Error("Could not check this draft. Please retry.");
    if (published.data)
      throw new Error(
        "This draft is already published. Open the thesis from your profile.",
      );
    const r = await context.supabase
      .from("thesis_drafts")
      .upsert(
        { id: data.id, user_id: context.userId, body: data.body },
        { onConflict: "id" },
      )
      .select("id")
      .single();
    if (r.error)
      throw new Error("Could not save your private draft. Please retry.");
    return r.data;
  });
export const deleteDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => idSchema.parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase
      .from("thesis_drafts")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (r.error) throw new Error("Could not remove the draft.");
  });
export const publicCollections = createServerFn({ method: "GET" })
  .validator((d: unknown) => researchPage.parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const start = data.page * 20;
    const r = await publicClient()
      .from("research_collections")
      .select("*")
      .eq("user_id", data.userId)
      .eq("is_public", true)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + 20);
    if (r.error) throw new Error("Could not load collections.");
    return {
      collections: (r.data ?? []).slice(0, 20),
      hasMore: (r.data?.length ?? 0) > 20,
    };
  });
export const ownerCollections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => pageSchema.parse(d))
  .handler(async ({ data, context }) => {
    const start = data.page * 20;
    const r = await context.supabase
      .from("research_collections")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + 20);
    if (r.error) throw new Error("Could not load your collections.");
    return {
      collections: (r.data ?? []).slice(0, 20),
      hasMore: (r.data?.length ?? 0) > 20,
    };
  });
export const saveCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => collectionInput.parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase
      .from("research_collections")
      .upsert({ ...data, user_id: context.userId }, { onConflict: "id" });
    if (r.error?.code === "23505")
      throw new Error("You already have a collection with that name.");
    if (r.error) throw new Error("Could not save this collection.");
  });
export const deleteCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => idSchema.parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase
      .from("research_collections")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (r.error) throw new Error("Could not delete this collection.");
  });
export const setCollectionItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        collectionId: z.string().uuid(),
        thesisId: z.string().uuid(),
        add: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const r = data.add
      ? await context.supabase
          .from("research_collection_items")
          .upsert(
            { collection_id: data.collectionId, thesis_id: data.thesisId },
            { onConflict: "collection_id,thesis_id", ignoreDuplicates: true },
          )
      : await context.supabase
          .from("research_collection_items")
          .delete()
          .eq("collection_id", data.collectionId)
          .eq("thesis_id", data.thesisId);
    if (r.error)
      throw new Error(
        "Could not update the collection. Choose a published thesis and a collection you own.",
      );
  });
export const collectionTheses = createServerFn({ method: "GET" })
  .validator((d: unknown) =>
    idSchema
      .extend({ page: z.number().int().min(0).max(10000).default(0) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    // Public collection reads use anon explicitly. Private collection reads require a verified caller below.
    const { publicClient } = await import("./thesis-db.server");
    return readCollection(publicClient(), data.id, data.page);
  });
export const privateCollectionTheses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    idSchema
      .extend({ page: z.number().int().min(0).max(10000).default(0) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const collection = await context.supabase
      .from("research_collections")
      .select("id")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (collection.error || !collection.data)
      throw new Error("Collection not found.");
    return readCollection(context.supabase, data.id, data.page);
  });
async function readCollection(
  sb: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >,
  id: string,
  page: number,
) {
  const start = page * 20;
  const r = await sb
    .from("research_collection_items")
    .select("thesis_id")
    .eq("collection_id", id)
    .order("created_at", { ascending: false })
    .order("thesis_id", { ascending: false })
    .range(start, start + 20);
  if (r.error) throw new Error("Could not load collection research.");
  const ids = (r.data ?? []).slice(0, 20).map((x) => x.thesis_id);
  if (!ids.length) return { theses: [], hasMore: false };
  const t = await sb
    .from("theses")
    .select(FIELDS)
    .in("id", ids)
    .eq("is_demo", false)
    .is("archived_at", null);
  if (t.error) throw new Error("Could not load collection research.");
  const items = await enrich(t.data ?? []);
  return {
    theses: ids.flatMap((id) => items.filter((t) => t.uuid === id)),
    hasMore: (r.data?.length ?? 0) > 20,
  };
}
export const portfolioQuery = (userId: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["research-portfolio", userId],
    queryFn: () => portfolioSummary({ data: { userId } }),
  });
export const likedQuery = (userId: string, page: number) =>
  queryOptions({
    ...publicRefresh,
    gcTime: 0,
    queryKey: ["liked-theses", userId, page],
    queryFn: () => listLiked({ data: { page } }),
  });
export const draftsQuery = (userId: string, page: number) =>
  queryOptions({
    gcTime: 0,
    queryKey: ["research-drafts", userId, page],
    queryFn: () => listDrafts({ data: { page } }),
  });
export const activityQuery = (userId: string, owner: boolean, page = 0) =>
  queryOptions({
    ...publicRefresh,
    gcTime: 0,
    queryKey: ["research-activity", userId, owner, page],
    queryFn: () =>
      owner
        ? ownerActivity({ data: { page } })
        : publicActivity({ data: { userId, page } }),
  });
export const collectionsQuery = (
  userId: string,
  owner: boolean,
  page: number,
) =>
  queryOptions({
    ...publicRefresh,
    gcTime: 0,
    queryKey: ["research-collections", userId, owner, page],
    queryFn: () =>
      owner
        ? ownerCollections({ data: { page } })
        : publicCollections({ data: { userId, page } }),
  });
