import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export type TipDashboard = {
  sent_atomic: string;
  earned_atomic: string;
  sent_count: number;
  received_count: number;
  rows: {
    id: string;
    thesis_id: string | null;
    payer_id: string;
    creator_id: string;
    gross_atomic: string;
    creator_atomic: string;
    platform_atomic: string;
    signature: string;
    created_at: string;
    verified_at: string;
  }[];
};
export const readTipDashboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        direction: z.enum(["sent", "received"]),
        page: z.number().int().min(0).max(100000),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await (context.supabase as unknown as SupabaseClient).rpc("my_tip_dashboard", {
      _direction: data.direction,
      _page: data.page,
    });
    if (result.error || !result.data)
      throw new Error("Could not load tips. Check the profile tips migration and try again.");
    return result.data as unknown as TipDashboard;
  });
