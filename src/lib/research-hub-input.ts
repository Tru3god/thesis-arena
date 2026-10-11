import { z } from "zod";
import { priceAtomic } from "./research-price";

export const researchRequestInput = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().min(0),
    kind: z.enum(["commission", "bounty"]),
    title: z.string().trim().min(1, "Add a research title.").max(160),
    brief: z.string().trim().min(1, "Add a research brief.").max(6000),
    deliverables: z.string().trim().min(1, "Describe the deliverables.").max(3000),
    judging_criteria: z.string().trim().min(1, "Add acceptance or judging criteria.").max(3000),
    topic: z.string().trim().max(80),
    budget: z.string().refine((value) => {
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

/** Exact micro-USDC allocation. A proposal only: it does not move or secure funds. */
export function researchRewardPreview(budget: string, winners: number) {
  if (!Number.isInteger(winners) || winners < 1 || winners > 50)
    throw new Error("Choose 1–50 winners.");
  const gross = BigInt(priceAtomic(budget));
  if (gross < 1000000n || gross > 1000000000000n)
    throw new Error("Budget is outside the supported range.");
  const platform = gross / 10n;
  const net = gross - platform;
  const count = BigInt(winners);
  const base = net / count;
  const remainder = net % count;
  return {
    gross: gross.toString(),
    platform: platform.toString(),
    net: net.toString(),
    rewards: Array.from({ length: winners }, (_, index) =>
      (base + (BigInt(index) < remainder ? 1n : 0n)).toString(),
    ),
  };
}
