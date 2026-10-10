import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export type EarningsSource = "all" | "tips" | "premium" | "subscriptions";
export type CreatorEarnings = {
  total_atomic: string;
  tips_atomic: string;
  premium_atomic: string;
  subscriptions_atomic: string;
  count: number;
  rows: {
    id: string;
    source: Exclude<EarningsSource, "all">;
    net_atomic: string;
    signature: string;
    received_at: string;
    thesis_id: string | null;
  }[];
};
export const readCreatorEarnings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        source: z.enum(["all", "tips", "premium", "subscriptions"]),
        page: z.number().int().min(0).max(100000),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await (context.supabase as unknown as SupabaseClient).rpc(
      "my_creator_earnings",
      { _source: data.source, _page: data.page },
    );
    if (result.error || !result.data)
      throw new Error(
        "Could not load earnings. Please try again. If the problem continues, check that the earnings migration is installed.",
      );
    return result.data as unknown as CreatorEarnings;
  });
