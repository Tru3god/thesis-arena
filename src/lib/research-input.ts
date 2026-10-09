import { z } from "zod";
import { HORIZONS } from "./thesis-input";
import { onchainSchema } from "./onchain-input";
import { settlementRuleSchema } from "./settlement-input";
import { imagePathsSchema } from "./thesis-image-input";
export const draftBodySchema = z
  .object({
    access_type: z.enum(["free", "premium", "super"]).optional(),
    public_preview: z.string().max(500).optional(),
    unlock_price: z.string().max(30).optional(),
    asset: z.string().max(60),
    ticker: z.string().max(10),
    headline: z.string().max(160),
    reasoning: z.string().max(4000),
    invalidation: z.string().max(1000),
    horizon: z.union([z.enum(HORIZONS), z.literal("")]),
    target: z.string().max(40),
    evidence: z.string().max(2000),
    deadline: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
    position: z.enum(["Bullish", "Bearish"]),
    conviction: z.number().int().min(1).max(10),
    settlement_rule: z.union([settlementRuleSchema, z.literal("")]),
    token: z
      .object({
        id: z.string().max(200),
        name: z.string().max(100),
        symbol: z.string().max(20),
        onchain: onchainSchema.optional(),
      })
      .strict()
      .nullable(),
    image_paths: imagePathsSchema,
  })
  .strict()
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).length <= 20000,
    "Keep the draft under 20 KB.",
  );
export type DraftBody = z.infer<typeof draftBodySchema>;
export const collectionInput = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(280),
    is_public: z.boolean(),
  })
  .strict();
export const researchPage = z.object({
  userId: z.string().uuid(),
  page: z.number().int().min(0).max(10000).default(0),
});
