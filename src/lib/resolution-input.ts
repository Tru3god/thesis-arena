import { z } from "zod";
import { onchainSchema } from "./onchain-input";
export const outcomeSchema = z.enum(["correct", "incorrect", "void"]);
export const sourceSchema = z
  .string()
  .trim()
  .max(1000)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Use an HTTPS evidence URL without credentials.");
export const requestResolutionSchema = z.object({
  id: z.string().uuid(),
  thesisId: z.string().uuid(),
  outcome: outcomeSchema,
  explanation: z.string().trim().min(40).max(4000),
  evidenceUrl: sourceSchema,
});
export const reviewResolutionSchema = z
  .object({
    requestId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    outcome: outcomeSchema,
    notes: z.string().trim().min(40).max(4000),
    source: z.string().trim().max(1000),
    eligible: z.boolean(),
    criteriaConfirmed: z.literal(true),
    includePriceCheck: z.boolean().default(false),
    pricePool: onchainSchema.optional(),
  })
  .superRefine((data, context) => {
    if (data.decision === "approved" && !sourceSchema.safeParse(data.source).success)
      context.addIssue({
        code: "custom",
        path: ["source"],
        message: "Enter an HTTPS verification source.",
      });
    if (data.outcome === "void" && data.eligible)
      context.addIssue({
        code: "custom",
        path: ["eligible"],
        message: "Void outcomes cannot count towards accuracy.",
      });
  });
const evidenceFields = {
  price: z.number().finite().positive(),
  currency: z.literal("USD"),
  observedAt: z.string().datetime({ offset: true }),
  checkedAt: z.string().datetime({ offset: true }),
  source: sourceSchema,
  target: z.number().finite().positive(),
  targetMet: z.boolean(),
};
export const priceEvidenceSchema = z.discriminatedUnion("provider", [
  z.object({
    ...evidenceFields,
    provider: z.literal("coingecko-coin"),
    intervalSeconds: z.literal(3600),
    confirmationDelaySeconds: z.literal(172800),
    product: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
    mode: z.enum(["latest_close", "deadline"]),
    candle: z.tuple([
      z.number().int(),
      z.number().finite().positive(),
      z.number().finite().positive(),
      z.number().finite().positive(),
      z.number().finite().positive(),
    ]),
  }),
  z.object({
    ...evidenceFields,
    provider: z.literal("coinbase"),
    product: z.string().regex(/^(BTC|ETH|SOL|ADA|AVAX|XRP)-USD$/),
    mode: z.enum(["live", "deadline"]),
  }),
  z.object({
    ...evidenceFields,
    provider: z.literal("coingecko-onchain"),
    intervalSeconds: z.literal(1).optional(),
    confirmationDelaySeconds: z.literal(172800).optional(),
    candleFormat: z.literal("close_seconds_open_high_low_close_volume").optional(),
    product: z.string(),
    mode: z.enum(["latest_close", "deadline"]),
    identity: onchainSchema,
    pool: onchainSchema,
    tokenSide: z.enum(["base", "quote"]),
    poolReserveUsd: z.number().finite().positive(),
    poolSelection: z.enum(["highest_reserve_at_check", "reviewer_pinned_pool"]),
    candle: z.tuple([
      z.number().int(),
      z.number().positive(),
      z.number().positive(),
      z.number().positive(),
      z.number().positive(),
      z.number().positive(),
    ]),
  }),
]);
export type PriceEvidence = z.infer<typeof priceEvidenceSchema>;
