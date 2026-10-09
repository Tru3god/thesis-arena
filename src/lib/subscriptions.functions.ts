import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { priceAtomic } from "./research-price";
const creatorInput = z.object({ creatorId: z.string().uuid() });
export function subscriptionAmount(price: string) {
  const amount = priceAtomic(price);
  if (BigInt(amount) < 100000n || BigInt(amount) > 10000000000n || BigInt(amount) % 10n)
    throw new Error(
      "Use a monthly USDC price from $0.10 to $10,000 with up to five decimal places.",
    );
  return amount;
}
const planSchema = z.object({
  id: z.string().uuid(),
  amount_atomic: z.union([z.string(), z.number().int().safe()]).transform(String),
});
export const subscriptionOverview = createServerFn({ method: "GET" })
  .validator((d: unknown) => creatorInput.parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient() as SupabaseClient;
    const [plan, count] = await Promise.all([
      sb
        .from("creator_subscription_plans")
        .select("id,amount_atomic")
        .eq("creator_id", data.creatorId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
      sb.rpc("inner_thesians_count", { _creator_id: data.creatorId }),
    ]);
    if (plan.error || count.error)
      throw new Error("Could not load subscription information. Please retry.");
    return {
      plan: plan.data ? planSchema.parse(plan.data) : null,
      count: z
        .union([z.number(), z.string().regex(/^\d+$/)])
        .transform(Number)
        .pipe(z.number().int().nonnegative().safe())
        .parse(count.data),
    };
  });
export const setSubscriptionPrice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ requestId: z.string().uuid(), price: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    const amount = subscriptionAmount(data.price);
    const result = await (context.supabase as SupabaseClient).rpc(
      "set_creator_subscription_price",
      { _id: data.requestId, _amount_atomic: amount },
    );
    if (result.error) throw new Error("Could not save your subscription price. Please retry.");
    return z.string().uuid().parse(result.data);
  });
const memberSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  display_name: z.string(),
  avatar_url: z.string().nullable(),
});
export const innerThesians = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    creatorInput.extend({ page: z.number().int().min(0).max(4999) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const result = await (context.supabase as SupabaseClient).rpc("inner_thesians_list", {
      _creator_id: data.creatorId,
      _offset: data.page * 20,
    });
    if (result.error)
      throw new Error(
        "Only active Inner Thesians can view this list. If you are subscribed, retry.",
      );
    return z.array(memberSchema).parse(result.data);
  });
export const subscriptionOverviewQuery = (creatorId: string) =>
  queryOptions({
    queryKey: ["subscription-overview", creatorId],
    queryFn: () => subscriptionOverview({ data: { creatorId } }),
    staleTime: 0,
    refetchInterval: 30000,
  });
export const innerThesiansQuery = (creatorId: string, viewerId: string, page: number) =>
  queryOptions({
    queryKey: ["inner-thesians", creatorId, viewerId, page],
    queryFn: () => innerThesians({ data: { creatorId, page } }),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30000,
    retry: false,
  });

export const myCreatorMembership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => creatorInput.parse(d))
  .handler(async ({ data, context }) => {
    const r = await (context.supabase as SupabaseClient).rpc("my_creator_membership", {
      _creator: data.creatorId,
    });
    if (r.error) throw new Error("Could not load your membership. Please retry.");
    return z
      .object({
        id: z.string().uuid(),
        status: z.enum(["pending", "active", "cancelled"]),
        active: z.boolean(),
        paidUntil: z.string().nullable(),
      })
      .nullable()
      .parse(r.data);
  });
export const cancelCreatorMembership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const r = await (context.supabase as SupabaseClient).rpc("cancel_creator_subscription", {
      _id: data.id,
    });
    if (r.error || r.data !== true)
      throw new Error("Could not cancel your subscription. Please retry.");
    // Membership cancellation must succeed even if Privy is temporarily unavailable.
    // Its database trigger stops renewals immediately; the consent UI exposes retry.
    try {
      const { stopRenewal } = await import("./renewals/service.server");
      await stopRenewal(context as import("./wallet/identity.server").WalletContext, data.id);
    } catch {
      /* Provider revocation remains pending and visible to the subscriber. */
    }
    return true;
  });
export const myMembershipQuery = (creatorId: string, viewerId: string) =>
  queryOptions({
    queryKey: ["my-membership", creatorId, viewerId],
    queryFn: () => myCreatorMembership({ data: { creatorId } }),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30000,
    retry: false,
  });
