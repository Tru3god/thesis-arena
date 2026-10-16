import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Readies an immutable devnet intent. It neither signs nor broadcasts a transaction. */
export const prepareResearchBountyFunding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ id: z.string().uuid(), revision: z.number().int().positive() })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { prepareBounty } = await import("./research-bounties/service.server");
    return prepareBounty(context, data);
  });
/** Confirms or refreshes the SAME finalized funding signature. Never makes another deposit. */
export const confirmResearchBountyFunding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { confirmBounty } = await import("./research-bounties/service.server");
    return confirmBounty(context, data);
  });
