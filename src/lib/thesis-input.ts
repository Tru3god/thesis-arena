import { onchainSchema } from "./onchain-input";
import { tokenIdSchema } from "./market-input";
import { z } from "zod";

export const HORIZONS = [
  "1 month",
  "3 months",
  "6 months",
  "12 months",
  "18 months",
  "2 years",
  "2–3 years",
  "5 years",
] as const;

export const thesisInputSchema = z.object({
  market_token_id: tokenIdSchema.optional(),
  market_identity: onchainSchema.optional(),
  deadline: z.string().datetime().optional(),
  asset: z.string().trim().min(1).max(60),
  ticker: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,10}$/),
  position: z.enum(["Bullish", "Bearish"]),
  headline: z.string().trim().min(10).max(160),
  reasoning: z.string().trim().min(40).max(4000),
  conviction: z.number().int().min(1).max(10),
  invalidation: z.string().trim().min(10).max(1000),
  horizon: z.enum(HORIZONS),
  target: z.string().trim().max(40),
  evidence: z
    .array(
      z
        .string()
        .max(300)
        .url()
        .refine((value) => /^https?:\/\//i.test(value), "Use an HTTP or HTTPS link."),
    )
    .max(5),
});

export const publicationInputSchema = thesisInputSchema.extend({
  publication_id: z.string().uuid(),
});

export type ThesisInput = z.infer<typeof thesisInputSchema>;

/** Clamp month ends instead of overflowing Jan 31 into March. */
export function publicationExpiry(horizon: ThesisInput["horizon"], publishedAt: Date): string {
  const months = [1, 3, 6, 12, 18, 24, 36, 60][HORIZONS.indexOf(horizon)]!;
  const result = new Date(publishedAt);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result.toISOString();
}
