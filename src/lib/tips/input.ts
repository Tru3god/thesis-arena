import { z } from "zod";
import { atomicAmount, type TransferQuote } from "@/lib/wallet/networks";
import { WalletFault } from "@/lib/wallet/errors";

export const tipInput = z
  .object({ id: z.string().uuid(), thesisId: z.string().uuid(), amount: z.string().max(20) })
  .strict();
export function tipSplit(amount: string) {
  let gross: bigint;
  try {
    gross = atomicAmount(amount, 6);
  } catch {
    throw new WalletFault("Enter a valid USDC amount.");
  }
  if (gross < 100000n || gross > 10000000000n || gross % 10n !== 0n)
    throw new WalletFault("Enter between 0.10 and 10,000 USDC, with up to five decimal places.");
  return {
    gross: String(gross),
    creator: String((gross * 9n) / 10n),
    platform: String(gross / 10n),
  };
}
export type TipQuote = {
  id: string;
  thesisId: string;
  creatorId: string;
  creatorHandle: string;
  creatorAddress: string;
  treasuryAddress: string;
  gross: string;
  creator: string;
  platform: string;
  transfer: TransferQuote;
};
