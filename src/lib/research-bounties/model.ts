export const BOUNTY_PROGRAM = "AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1";
export const BOUNTY_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const BOUNTY_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export type ChainSlot = { gross: string; state: number; researcher: string; submission: string };
export type BountyState = {
  remaining: string;
  disputed: boolean;
  cancelled: boolean;
  refunded: boolean;
  reviewLocked?: boolean;
  slots: ChainSlot[];
};
export type BountyFunding = {
  request_id: string;
  user_id: string;
  revision: number;
  network: "solana-devnet";
  genesis: string;
  program_address: string;
  mint_address: string;
  host_address: string;
  reviewer_address: string;
  gateway_address: string;
  treasury_address: string;
  escrow_address: string;
  vault_address: string;
  manifest: string;
  terms_hash: string;
  gross_slots: (string | number)[];
  deadline: string;
  review_until: string;
  settle_after: string;
  funding_signature: string | null;
  funded_at: string | null;
  chain_slot: number | null;
  chain_state: BountyState | null;
  observed_at: string | null;
  created_at: string;
};
/** Time alone never proves payment or settlement. Disputes continue to block settlement. */
export function bountyPhase(row: BountyFunding, now = Date.now()) {
  if (!row.funded_at || !row.chain_state) return "awaiting_funding";
  const state = row.chain_state;
  if (state.cancelled) return "cancelled";
  if (state.disputed) return "disputed";
  if (state.remaining === "0" && state.slots.every((s) => s.state === 2 || s.state === 3))
    return "settled";
  if (now < Date.parse(row.deadline)) return "open";
  if (now < Date.parse(row.review_until)) return "review";
  if (now < Date.parse(row.settle_after)) return "appeal";
  return "awaiting_settlement";
}
export function bountyAccounting(state: BountyState) {
  let researchers = 0n,
    platform = 0n,
    refunded = 0n,
    held = 0n;
  for (const slot of state.slots) {
    const gross = BigInt(slot.gross);
    if (slot.state === 2) {
      const fee = (gross * 200n) / 10000n;
      platform += fee;
      researchers += gross - fee;
    } else if (slot.state === 3) refunded += gross;
    else held += gross;
  }
  return {
    researchers: String(researchers),
    platform: String(platform),
    refunded: String(refunded),
    held: String(held),
  };
}

export type BountySubmission = {
  id: string;
  request_id: string;
  user_id: string;
  researcher_address: string;
  title: string;
  content: string;
  evidence_url: string | null;
  manifest: string;
  content_hash: string;
  status: "prepared" | "submitted" | "confirmed" | "expired";
  unsigned_wire: string | null;
  blockhash: string | null;
  expires_at: string | null;
  fee_lamports: number | null;
  rent_lamports: number | null;
  signed_wire: string | null;
  signature: string | null;
  chain_slot: number | null;
  confirmed_at: string | null;
  created_at: string;
};
export type BountyListing = {
  funding: BountyFunding;
  brief: {
    title: string;
    brief: string;
    deliverables: string;
    judging_criteria: string;
    topic: string;
    result_visibility: "public" | "private";
    winner_count: number;
  };
  author: { username: string; display_name: string };
  phase: ReturnType<typeof bountyPhase>;
};

export type BountyAwardProposal = {
  id: string;
  request_id: string;
  user_id: string;
  submission_id: string;
  slot_index: number;
  researcher_address: string;
  content_hash: string;
  gross_atomic: number;
  status: "prepared" | "submitted" | "confirmed" | "expired";
  unsigned_wire: string | null;
  signed_wire: string | null;
  signature: string | null;
  blockhash: string | null;
  fee_lamports: number | null;
  expires_at: string | null;
  confirmed_at: string | null;
  chain_slot: number | null;
  created_at: string;
};

export type BountyFundingTransaction = {
  id: string;
  request_id: string;
  user_id: string;
  status: "prepared" | "submitted" | "confirmed" | "expired";
  unsigned_wire: string | null;
  signed_wire: string | null;
  signature: string | null;
  blockhash: string | null;
  fee_lamports: number | null;
  rent_lamports: number | null;
  expires_at: string | null;
  chain_slot: number | null;
  confirmed_at: string | null;
  created_at: string;
};
