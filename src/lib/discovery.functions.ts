import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { discoveryInput, discoveryPlan } from "./discovery-input";
import { publicRefresh } from "./feed-input";
import { enrich } from "./thesis-db.functions";
import type { PublicProfile } from "./profile-input";
import type { Thesis } from "./theses";

async function readDiscovery(data: z.infer<typeof discoveryInput>, viewerId?: string) {
  const { publicClient } = await import("./thesis-db.server");
  const sb = publicClient();
  const plan = discoveryPlan(data.term);
  const { readRankedTheses } = await import("./ranked-theses.server");
  const [users, theses] = await Promise.all([
    plan.username
      ? sb
          .from("profiles")
          .select("id,username,display_name,avatar_url,bio,created_at")
          .like("username", plan.username)
          .order("username")
          .limit(11)
      : null,
    plan.ticker ? readRankedTheses(sb, { ticker: plan.ticker, page: data.page }, viewerId) : null,
  ]);
  if (users?.error) throw new Error("Could not search. Please retry.");
  return {
    users: (users?.data ?? []).slice(0, 10) as PublicProfile[],
    moreUsers: (users?.data?.length ?? 0) > 10,
    theses: theses ? await enrich(theses.rows) : ([] as Thesis[]),
    hasMore: theses?.hasMore ?? false,
    ticker: plan.ticker,
  };
}
export const searchDiscovery = createServerFn({ method: "GET" })
  .validator((input: unknown) => discoveryInput.parse(input))
  .handler(({ data }) => readDiscovery(data));
export const searchFollowedDiscovery = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => discoveryInput.parse(input))
  .handler(({ data, context }) => readDiscovery(data, context.userId));
export const discoveryQuery = (term: string, page: number, viewerId?: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["discovery", term, page, viewerId ?? "public"],
    queryFn: () =>
      viewerId
        ? searchFollowedDiscovery({ data: { term, page } })
        : searchDiscovery({ data: { term, page } }),
    gcTime: 0,
  });
