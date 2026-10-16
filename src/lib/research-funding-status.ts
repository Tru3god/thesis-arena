import { z } from "zod";
import type { BountyFunding, BountyFundingTransaction } from "./research-bounties/model";
const statusSchema = z.object({
  enabled: z.boolean(),
  funding: z
    .object({
      request_id: z.string(),
      user_id: z.string(),
      host_address: z.string(),
      gross_slots: z.array(z.union([z.number(), z.string()])),
      manifest: z.string(),
      deadline: z.string(),
      review_until: z.string(),
      settle_after: z.string(),
      funded_at: z.string().nullable(),
      funding_signature: z.string().nullable(),
    })
    .passthrough()
    .nullable(),
  transaction: z
    .object({
      id: z.string(),
      request_id: z.string(),
      user_id: z.string(),
      status: z.enum(["prepared", "submitted", "confirmed", "expired"]),
      unsigned_wire: z.string().nullable(),
      signed_wire: z.string().nullable(),
      signature: z.string().nullable(),
      blockhash: z.string().nullable(),
      expires_at: z.string().nullable(),
      fee_lamports: z.number().nullable(),
      rent_lamports: z.number().nullable(),
    })
    .passthrough()
    .nullable(),
});
/** An empty transport response is a recoverable error, never an unfunded/unlocked draft. */
export function checkedFundingStatus(
  value: unknown,
  userId: string,
  requestId: string,
): {
  enabled: boolean;
  funding: BountyFunding | null;
  transaction: BountyFundingTransaction | null;
} {
  const result = statusSchema.safeParse(value);
  if (!result.success)
    throw new Error("Funding status did not load completely. Refresh its status and try again.");
  const d = result.data;
  if (
    [d.funding, d.transaction].some(
      (r) => r && (r.user_id !== userId || r.request_id !== requestId),
    ) ||
    (!d.funding && d.transaction)
  )
    throw new Error("Funding status did not match this account. Refresh and sign in again.");
  return d as unknown as {
    enabled: boolean;
    funding: BountyFunding | null;
    transaction: BountyFundingTransaction | null;
  };
}
