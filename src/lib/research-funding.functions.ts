import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
const id = z.string().uuid();
export const readBountyFunding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ id }).strict().parse(v))
  .handler(async ({ data, context }) => {
    const { fundingStatus } = await import("./research-bounties/funding.server");
    return fundingStatus(context, data.id);
  });
export const prepareBountyDeposit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z.object({ id, requestId: id, revision: z.number().int().positive() }).strict().parse(v),
  )
  .handler(async ({ data, context }) => {
    const { prepareFunding } = await import("./research-bounties/funding.server");
    return prepareFunding(context, data);
  });
export const sendBountyDeposit = createServerFn({ method: "POST" })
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
    const { sendFunding } = await import("./research-bounties/funding.server");
    return sendFunding(context, data.id, data.signedWire);
  });
export const refreshBountyDeposit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ id }).strict().parse(v))
  .handler(async ({ data, context }) => {
    const { refreshFunding } = await import("./research-bounties/funding.server");
    return refreshFunding(context, data.id);
  });
