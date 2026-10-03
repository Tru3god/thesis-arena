import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { discoveryInput, discoveryPlan } from "./discovery-input";
import { publicRefresh } from "./feed-input";
import { enrich } from "./thesis-db.functions";
import type { PublicProfile } from "./profile-input";
import type { Thesis } from "./theses";

export const searchDiscovery = createServerFn({ method: "GET" })
  .validator((input: unknown) => discoveryInput.parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const plan = discoveryPlan(data.term);
    const start = data.page * 20;
    const [users, theses] = await Promise.all([
      plan.username
        ? sb
            .from("profiles")
            .select("id,username,display_name,avatar_url,bio,created_at")
            .like("username", plan.username)
            .order("username")
            .limit(11)
        : null,
      plan.ticker
        ? sb
            .from("theses")
            .select("*, thesis_comments(count), thesis_updates(count)")
            .eq("ticker", plan.ticker)
            .eq("is_demo", false)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(start, start + 20)
        : null,
    ]);
    if (users?.error || theses?.error) throw new Error("Could not search. Please retry.");
    return {
      users: (users?.data ?? []).slice(0, 10) as PublicProfile[],
      moreUsers: (users?.data?.length ?? 0) > 10,
      theses: theses?.data ? await enrich(theses.data.slice(0, 20)) : ([] as Thesis[]),
      hasMore: (theses?.data?.length ?? 0) > 20,
      ticker: plan.ticker,
    };
  });
export const discoveryQuery = (term: string, page: number) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["discovery", term, page],
    queryFn: () => searchDiscovery({ data: { term, page } }),
  });
