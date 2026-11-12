import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
const id = z.string().uuid();
export const browseResearchBounties = createServerFn({ method: "GET" })
  .validator((v: unknown) =>
    z
      .object({ page: z.number().int().min(0).max(10000).default(0) })
      .strict()
      .parse(v),
  )
  .handler(async ({ data }) => {
    const { browseBounties } = await import("./research-bounties/submissions.server");
    return browseBounties(data.page);
  });
export const readResearchBounty = createServerFn({ method: "GET" })
  .validator((v: unknown) => z.object({ id }).strict().parse(v))
  .handler(async ({ data }) => {
    const { readBounty } = await import("./research-bounties/submissions.server");
    return readBounty(data.id);
  });
export const listResearchSubmissions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        requestId: id.optional(),
        page: z.number().int().min(0).max(10000).optional(),
        pendingOnly: z.boolean().optional(),
      })
      .strict()
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { listSubmissions } = await import("./research-bounties/submissions.server");
    return listSubmissions(context, data.requestId, data.page, data.pendingOnly);
  });
export const prepareResearchSubmission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        id,
        requestId: id,
        title: z.string().trim().min(1).max(160),
        content: z.string().trim().min(1).max(20000),
        evidenceUrl: z
          .string()
          .url()
          .max(2000)
          .refine((v) => new URL(v).protocol === "https:")
          .nullable(),
      })
      .strict()
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { prepareSubmission } = await import("./research-bounties/submissions.server");
    return prepareSubmission(context, data);
  });
export const sendResearchSubmission = createServerFn({ method: "POST" })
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
    const { sendSubmission } = await import("./research-bounties/submissions.server");
    return sendSubmission(context, data.id, data.signedWire);
  });
export const refreshResearchSubmission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ id }).strict().parse(v))
  .handler(async ({ data, context }) => {
    const { refreshSubmission } = await import("./research-bounties/submissions.server");
    return refreshSubmission(context, data.id);
  });

export const listPublicResearchSubmissions = createServerFn({ method: "GET" })
  .validator((v: unknown) =>
    z
      .object({ requestId: id, page: z.number().int().min(0).max(10000).optional() })
      .strict()
      .parse(v),
  )
  .handler(async ({ data }) => {
    const { publicSubmissions } = await import("./research-bounties/submissions.server");
    return publicSubmissions(data.requestId, data.page);
  });
