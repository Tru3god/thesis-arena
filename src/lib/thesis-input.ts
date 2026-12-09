import { imagePathsSchema } from "./thesis-image-input";
import { settlementRuleSchema, settlementCriteria } from "./settlement-input";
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
  image_paths: imagePathsSchema.optional(),
  market_token_id: tokenIdSchema.optional(),
  market_identity: onchainSchema.optional(),
  deadline: z.string().datetime().optional(),
  settlement_rule: settlementRuleSchema.optional(),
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

export const publicationInputSchema = thesisInputSchema
  .extend({
    publication_id: z.string().uuid(),
    access_type: z.enum(["free", "premium", "super"]).default("free"),
    public_preview: z.string().trim().max(500).optional(),
    unlock_price_atomic: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.access_type !== "free") {
      if (!data.public_preview || data.public_preview.length < 40)
        ctx.addIssue({
          code: "custom",
          path: ["public_preview"],
          message: "Write a public preview of 40–500 characters.",
        });
      if (data.settlement_rule)
        ctx.addIssue({
          code: "custom",
          path: ["settlement_rule"],
          message: "Automatic settlement currently requires a Free Thesis.",
        });
    }
    if (data.access_type === "premium") {
      const value = data.unlock_price_atomic;
      if (
        !value ||
        !/^[1-9][0-9]{0,10}$/.test(value) ||
        BigInt(value) < 100000n ||
        BigInt(value) > 10000000000n ||
        BigInt(value) % 10n !== 0n
      )
        ctx.addIssue({
          code: "custom",
          path: ["unlock_price_atomic"],
          message: "Set a USDC price from $0.10 to $10,000 with up to five decimal places.",
        });
    } else if (data.unlock_price_atomic !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["unlock_price_atomic"],
        message: "Only Premium Thesis has an unlock price.",
      });
    }
    if (!data.settlement_rule) return;
    if (
      !data.settlement_rule.startsWith("cg_") ||
      (!data.market_token_id && !data.market_identity) ||
      (!!data.market_token_id && !!data.market_identity) ||
      data.market_token_id?.startsWith("cmc-")
    )
      ctx.addIssue({
        code: "custom",
        path: ["settlement_rule"],
        message:
          "Select a CoinGecko coin or contract token and a CoinGecko Analyst closing-price rule.",
      });
    if (
      !/^\d+(\.\d+)?$/.test(data.target) ||
      !Number.isFinite(Number(data.target)) ||
      Number(data.target) <= 0
    )
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "Automatic settlement requires a plain positive USD target.",
      });
    if (data.invalidation !== settlementCriteria(data.settlement_rule))
      ctx.addIssue({
        code: "custom",
        path: ["invalidation"],
        message: "Automatic settlement must use the displayed price-only criteria.",
      });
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
