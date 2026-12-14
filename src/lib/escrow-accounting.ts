import { commercePaymentSplit } from "./payment-fees";
/** Shared allocation rules only. This module does not verify a payment or move funds. */
export const MAX_ESCROW_ATOMIC = 9_007_199_254_740_991n;
export function splitResearchPayment(amountAtomic: string) {
  return commercePaymentSplit(amountAtomic);
}
/** Historical receipt arithmetic only; never used for a new quote. */
export function legacyResearchPaymentSplit(amountAtomic: string) {
  if (!/^[1-9][0-9]{0,15}$/.test(amountAtomic)) {
    throw new Error("Price must be a positive integer string in atomic units");
  }
  const gross = BigInt(amountAtomic);
  if (gross > MAX_ESCROW_ATOMIC) throw new Error("Price exceeds supported atomic units");
  // Round the platform share down; the creator receives the remaining dust.
  const platform = gross / 10n;
  return {
    grossAtomic: gross.toString(),
    platformAtomic: platform.toString(),
    creatorAtomic: (gross - platform).toString(),
    platformFeeBps: 1000 as const,
  };
}
