import { commerceBountySplits } from "./payment-fees";
import { z } from "zod";
import { priceAtomic } from "./research-price";

export const researchRequestInput = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().min(0).max(2147483646),
    kind: z.enum(["commission", "bounty"]),
    title: z.string().trim().min(1, "Add a research title.").max(160),
    brief: z.string().trim().min(1, "Add a research brief.").max(6000),
    deliverables: z.string().trim().min(1, "Describe the deliverables.").max(3000),
    judging_criteria: z.string().trim().min(1, "Add acceptance or judging criteria.").max(3000),
    topic: z.string().trim().max(80),
    budget: z
      .string()
      .max(20)
      .refine((value) => {
        if (value.length > 20) return false;
        try {
          const atomic = BigInt(priceAtomic(value));
          return atomic >= 1000000n && atomic <= 1000000000000n;
        } catch {
          return false;
        }
      }, "Enter a USDC budget from 1 to 1,000,000."),
    winner_count: z.number().int().min(1).max(50),
    deadline: z.string().datetime({ offset: true }),
    result_visibility: z.enum(["public", "private"]),
  })
  .strict()
  .refine((value) => value.kind !== "commission" || value.winner_count === 1, {
    message: "A commission has one researcher.",
    path: ["winner_count"],
  });
export type ResearchRequestInput = z.infer<typeof researchRequestInput>;

/** Proposed fixed gross slots. Fees are earned only when a slot is awarded. */
export const RESEARCH_AWARD_FEE_BPS = 100;
export function researchRewardPreview(budget: string, winners: number) {
  if (!Number.isInteger(winners) || winners < 1 || winners > 50)
    throw new Error("Choose 1–50 winners.");
  if (budget.length > 20) throw new Error("Budget is outside the supported range.");
  const gross = BigInt(priceAtomic(budget));
  if (gross < 1000000n || gross > 1000000000000n)
    throw new Error("Budget is outside the supported range.");
  const count = BigInt(winners);
  const base = gross / count;
  const remainder = gross % count;
  const grossSlots = Array.from({ length: winners }, (_, index) =>
    (base + (BigInt(index) < remainder ? 1n : 0n)).toString(),
  );
  const capped = commerceBountySplits(grossSlots);
  const slots = Array.from({ length: winners }, (_, index) => {
    const amount = base + (BigInt(index) < remainder ? 1n : 0n);
    const fee = BigInt(capped[index]!.platformAtomic);
    return { gross: amount.toString(), fee: fee.toString(), reward: (amount - fee).toString() };
  });
  const platform = slots.reduce((sum, slot) => sum + BigInt(slot.fee), 0n);
  return {
    gross: gross.toString(),
    platform: platform.toString(),
    net: (gross - platform).toString(),
    rewards: slots.map((slot) => slot.reward),
    slots,
  };
}

/** Estimates a finalized award plan; unawarded gross slots are fully refundable. */
export function researchAwardTotals(budget: string, winners: number, awardedSlots: number[]) {
  const preview = researchRewardPreview(budget, winners);
  if (
    new Set(awardedSlots).size !== awardedSlots.length ||
    awardedSlots.some((index) => !Number.isInteger(index) || index < 0 || index >= winners)
  )
    throw new Error("Choose distinct valid winner slots.");
  const awarded = new Set(awardedSlots);
  const sum = (values: string[]) =>
    values.reduce((total, value) => total + BigInt(value), 0n).toString();
  return {
    researcher: sum(
      preview.slots.filter((_, index) => awarded.has(index)).map((slot) => slot.reward),
    ),
    platform: sum(preview.slots.filter((_, index) => awarded.has(index)).map((slot) => slot.fee)),
    refund: sum(preview.slots.filter((_, index) => !awarded.has(index)).map((slot) => slot.gross)),
  };
}
