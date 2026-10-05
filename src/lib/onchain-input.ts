import { z } from "zod";
export const onchainSchema = z
  .object({
    network: z.enum(["solana", "ethereum", "base", "bsc", "arbitrum", "polygon"]),
    address: z.string().max(64),
  })
  .strict()
  .superRefine((ref, ctx) => {
    if (
      !(ref.network === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-fA-F]{40}$/).test(
        ref.address,
      )
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid token contract or mint." });
  })
  .transform((ref) => ({
    ...ref,
    address: ref.network === "solana" ? ref.address : ref.address.toLowerCase(),
  }));
export type OnchainRef = z.infer<typeof onchainSchema>;
export const marketKey = (ref: OnchainRef) => `${ref.network}:${ref.address}`;
export function performance(
  entry: number,
  current: number,
  target: number | null,
  position: string,
) {
  if (![entry, current].every((x) => Number.isFinite(x) && x > 0)) return null;
  const change = (current / entry - 1) * 100;
  const validTarget =
    target !== null &&
    Number.isFinite(target) &&
    target > 0 &&
    (position === "Bullish" ? target > entry : target < entry);
  return {
    change,
    directional: position === "Bearish" ? -change : change,
    progress: validTarget ? ((current - entry) / (target! - entry)) * 100 : null,
  };
}
