import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
const id = z.string().uuid();
export const readHostBountyReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({ id, page: z.number().int().min(0).max(10000).default(0) })
      .strict()
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { hostReview } = await import("./research-bounties/awards.server");
    return hostReview(context, data.id, data.page);
  });
export const prepareBountyAward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({ id, requestId: id, submissionId: id, slot: z.number().int().min(0).max(49) })
      .strict()
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { prepareAward } = await import("./research-bounties/awards.server");
    return prepareAward(context, data);
  });
export const sendBountyAward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        id,
        signedWire: z
          .string()
          .regex(/^[A-Za-z0-9+/]+=*$/)
          .max(2500)
          .optional(),
      })
      .strict()
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { sendAward } = await import("./research-bounties/awards.server");
    return sendAward(context, data.id, data.signedWire);
  });
export const refreshBountyAward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ id }).strict().parse(v))
  .handler(async ({ data, context }) => {
    const { refreshAward } = await import("./research-bounties/awards.server");
    return refreshAward(context, data.id);
  });
