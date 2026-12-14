import type { PaymentFeePolicy } from "@/lib/payment-fees";
import { z } from "zod";
import type { TransferQuote } from "@/lib/wallet/networks";
export const checkoutInput = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["premium", "subscription"]),
    targetId: z.string().uuid(),
  })
  .strict();
export type CheckoutInput = z.infer<typeof checkoutInput>;
export type CheckoutQuote = CheckoutInput & {
  feePolicy?: PaymentFeePolicy;
  creatorId: string;
  creatorHandle: string;
  creatorAddress: string;
  treasuryAddress: string;
  gross: string;
  creator: string;
  platform: string;
  transfer: TransferQuote;
};
export type CheckoutReceipt = {
  status: "pending" | "confirmed" | "failed";
  signature: string;
  subscriptionId: string | null;
  accessGranted: boolean;
};
