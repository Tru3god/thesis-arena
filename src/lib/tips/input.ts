import { commercePaymentSplit, type PaymentFeePolicy } from "@/lib/payment-fees";
import { z } from "zod";
import { atomicAmount, type TransferQuote } from "@/lib/wallet/networks";
import { WalletFault } from "@/lib/wallet/errors";

export const tipInput = z
  .object({ id: z.string().uuid(), thesisId: z.string().uuid(), amount: z.string().max(20) })
  .strict();
export const profileTipInput = z
  .object({ id: z.string().uuid(), profileId: z.string().uuid(), amount: z.string().max(20) })
  .strict();
export type TipTargetInput = { id: string; amount: string } & (
  { thesisId: string; profileId?: never } | { profileId: string; thesisId?: never }
);
export function tipSplit(amount: string) {
  let gross: bigint;
  try {
    gross = atomicAmount(amount, 6);
  } catch {
    throw new WalletFault("Enter a valid USDC amount.");
  }
  if (gross < 100000n || gross > 10000000000n || gross % 10n !== 0n)
    throw new WalletFault("Enter between 0.10 and 10,000 USDC, with up to five decimal places.");
  const split = commercePaymentSplit(String(gross));
  return {
    gross: split.grossAtomic,
    creator: split.creatorAtomic,
    platform: split.platformAtomic,
    feePolicy: split.feePolicy,
  };
}
export type TipQuote = {
  feePolicy?: PaymentFeePolicy;
  id: string;
  thesisId: string | null;
  creatorId: string;
  creatorHandle: string;
  creatorAddress: string;
  treasuryAddress: string;
  gross: string;
  creator: string;
  platform: string;
  transfer: TransferQuote;
};
