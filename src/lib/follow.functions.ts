import { followListInput, followStatusListInput, type FollowListKind } from "./follow-list-input";
import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { publicRefresh } from "./feed-input";
const targetSchema = z.object({ userId: z.string().uuid() });
export const getFollowCounts = createServerFn({ method: "GET" })
  .validator((input: unknown) => targetSchema.parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const result = await publicClient().rpc("thesis_follow_counts", { _user_id: data.userId });
    if (result.error || !result.data?.[0]) throw new Error("Could not load follow counts.");
    return {
      followers: Number(result.data[0].followers),
      following: Number(result.data[0].following),
    };
  });
export const getFollowing = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => targetSchema.parse(input))
  .handler(async ({ data, context }) => {
    const result = await context.supabase
      .from("profile_follows")
      .select("following_id")
      .eq("follower_id", context.userId)
      .eq("following_id", data.userId)
      .maybeSingle();
    if (result.error) throw new Error("Could not load your follow status.");
    return !!result.data;
  });
export const setFollowing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => targetSchema.extend({ following: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    if (data.userId === context.userId) throw new Error("You cannot follow yourself.");
    const result = data.following
      ? await context.supabase
          .from("profile_follows")
          .upsert(
            { follower_id: context.userId, following_id: data.userId },
            { onConflict: "follower_id,following_id", ignoreDuplicates: true },
          )
      : await context.supabase
          .from("profile_follows")
          .delete()
          .eq("follower_id", context.userId)
          .eq("following_id", data.userId);
    if (result.error) throw new Error("Could not update your follow. Please retry.");
    return data.following;
  });
export const followCountsQuery = (userId: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["follow-counts", userId],
    queryFn: () => getFollowCounts({ data: { userId } }),
  });
export const followingQuery = (viewerId: string, userId: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["following", viewerId, userId],
    queryFn: () => getFollowing({ data: { userId } }),
    gcTime: 0,
  });

export const getFollowList = createServerFn({ method: "GET" })
  .validator((input: unknown) => followListInput.parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const { readFollowList } = await import("./follow-list.server");
    return readFollowList(publicClient(), data);
  });
export const getFollowingListStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => followStatusListInput.parse(input))
  .handler(async ({ data, context }) => {
    if (!data.userIds.length) return [] as string[];
    const result = await context.supabase
      .from("profile_follows")
      .select("following_id")
      .eq("follower_id", context.userId)
      .in("following_id", data.userIds);
    if (result.error) throw new Error("Could not load your follow statuses. Please retry.");
    return (result.data ?? []).map((row) => row.following_id);
  });
export const followListQuery = (userId: string, kind: FollowListKind, page: number) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["follow-list", userId, kind, page],
    queryFn: () => getFollowList({ data: { userId, kind, page } }),
  });
export const followingListStatusQuery = (viewerId: string, userIds: string[]) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["following-list-status", viewerId, userIds],
    queryFn: () => getFollowingListStatus({ data: { userIds } }),
    gcTime: 0,
  });
