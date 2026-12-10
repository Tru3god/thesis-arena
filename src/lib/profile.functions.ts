import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { enrich } from "./thesis-db.functions";
import {
  avatarPath,
  AVATAR_BUCKET,
  profileInputSchema,
  usernameSchema,
  type PublicProfile,
  type ProfileStats,
} from "./profile-input";

import { publicRefresh } from "./feed-input";

const PUBLIC_FIELDS =
  "id,username,display_name,avatar_url,bio,created_at,research_label";
const THESIS_FIELDS = "*, thesis_comments(count), thesis_updates(count)";
const pageSchema = z.object({
  page: z.number().int().min(0).max(100000).default(0),
});
export const PROFILE_PAGE_SIZE = 20;

export const getPublicProfile = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z.object({ username: z.string().max(100) }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<{ profile: PublicProfile; stats: ProfileStats } | null> => {
      const username = usernameSchema.safeParse(data.username);
      if (!username.success) return null;
      const { publicClient } = await import("./thesis-db.server");
      const sb = publicClient();
      const found = await sb
        .from("profiles")
        .select(PUBLIC_FIELDS)
        .eq("username", username.data)
        .maybeSingle();
      if (found.error) throw new Error("Could not load this profile.");
      if (!found.data) return null;
      const result = await sb.rpc("thesis_profile_stats", {
        _user_id: found.data.id,
      });
      if (result.error || !result.data?.[0])
        throw new Error("Could not load this profile's record.");
      const row = result.data[0];
      const eligible = Number(row.eligible);
      const correct = Number(row.correct);
      return {
        profile: found.data,
        stats: {
          published: Number(row.published),
          open: Number(row.open),
          resolved: Number(row.resolved),
          expired: Number(row.expired),
          eligible,
          correct,
          accuracy: eligible ? Math.round((correct / eligible) * 100) : null,
        },
      };
    },
  );

export const listProfileTheses = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    pageSchema.extend({ userId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const start = data.page * PROFILE_PAGE_SIZE;
    const result = await publicClient()
      .from("theses")
      .select(THESIS_FIELDS)
      .eq("author_id", data.userId)
      .eq("is_demo", false)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PROFILE_PAGE_SIZE);
    if (result.error) throw new Error("Could not load published theses.");
    return {
      theses: await enrich((result.data ?? []).slice(0, PROFILE_PAGE_SIZE)),
      hasMore: (result.data?.length ?? 0) > PROFILE_PAGE_SIZE,
    };
  });

export const listSavedTheses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => pageSchema.parse(input))
  .handler(async ({ data, context }) => {
    const start = data.page * PROFILE_PAGE_SIZE;
    const result = await context.supabase
      .from("saved_theses")
      .select(`id, theses!thesis_arch_saved_thesis_fk(${THESIS_FIELDS})`)
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PROFILE_PAGE_SIZE);
    if (result.error) throw new Error("Could not load your saved theses.");
    return {
      theses: await enrich(
        (result.data ?? [])
          .slice(0, PROFILE_PAGE_SIZE)
          .flatMap((row) => (row.theses ? [row.theses] : [])),
      ),
      hasMore: (result.data?.length ?? 0) > PROFILE_PAGE_SIZE,
    };
  });

export const editProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => profileInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const current = await context.supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", context.userId)
      .single();
    if (current.error)
      throw new Error("Could not load your profile. Please retry.");
    if (data.avatar_url && data.avatar_url !== current.data.avatar_url) {
      const path = avatarPath(
        data.avatar_url,
        context.userId,
        process.env["SUPABASE_URL"]!,
      );
      if (!path)
        throw new Error("Upload a profile picture to your own account.");
      const file = await context.supabase.storage
        .from(AVATAR_BUCKET)
        .list(context.userId, { search: path.split("/")[1]!, limit: 10 });
      if (
        file.error ||
        !file.data.some((item) => `${context.userId}/${item.name}` === path)
      )
        throw new Error(
          "This profile picture could not be verified. Please upload it again.",
        );
    }
    const { research_label, ...fields } = data;
    const result = await context.supabase
      .from("profiles")
      .update({
        ...fields,
        ...(research_label !== undefined
          ? { research_label: research_label || null }
          : {}),
        bio: data.bio || null,
      })
      .eq("id", context.userId)
      .select("*")
      .single();
    if (result.error?.code === "23505")
      throw new Error("That username is taken.");
    if (result.error || !result.data)
      throw new Error("Could not save your profile. Please retry.");
    return result.data;
  });

export const publicProfileQuery = (username: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["public-profile", username.toLowerCase()],
    queryFn: () => getPublicProfile({ data: { username } }),
  });
export const profileThesesQuery = (userId: string, page: number) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["profile-theses", userId, page],
    queryFn: () => listProfileTheses({ data: { userId, page } }),
  });
export const savedThesesQuery = (userId: string, page: number) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["saved-theses", userId, page],
    queryFn: () => listSavedTheses({ data: { page } }),
    gcTime: 0,
  });
