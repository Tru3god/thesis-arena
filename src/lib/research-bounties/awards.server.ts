import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ownedWallet, type WalletContext } from "@/lib/wallet/identity.server";
import { bountyRpc, verifyBountyFunding } from "./chain.server";
import {
  eligibleAward,
  buildAwardWire,
  authorizeAwardWire,
  verifyAwardReceipt,
} from "./awards-chain.server";
import type { BountyFunding, BountySubmission, BountyAwardProposal } from "./model";
import { z } from "zod";
const db = supabaseAdmin as unknown as SupabaseClient;
export function awardRpc() {
  if (process.env["THESIS_BOUNTY_DEVNET_AWARDS_ENABLED"] !== "true")
    throw new Error("Devnet award signing is not enabled yet.");
  const url = process.env["THESIS_BOUNTY_DEVNET_RPC_URL"];
  if (!url) throw new Error("Devnet award verification is not configured.");
  return bountyRpc(url, fetch, process.env["THESIS_ESCROW_DEVNET_RPC_URL"]);
}
async function hostFunding(c: WalletContext, id: string, verifyWallet = false) {
  const r = await c.supabase
    .from("research_bounty_funding")
    .select("*")
    .eq("request_id", id)
    .eq("user_id", c.userId)
    .not("funded_at", "is", null)
    .maybeSingle();
  if (r.error || !r.data) throw new Error("This funded bounty is not owned by your account.");
  const f = r.data as BountyFunding;
  if (verifyWallet && (await ownedWallet(c, "solana")) !== f.host_address)
    throw new Error("The original host wallet is required.");
  return f;
}
async function proof(f: BountyFunding, rpc: ReturnType<typeof bountyRpc>) {
  if (!f.funding_signature) throw new Error("Verified funding required.");
  return verifyBountyFunding(f, f.funding_signature, rpc);
}
async function candidate(c: WalletContext, f: BountyFunding, id: string) {
  const r = await c.supabase
    .from("research_bounty_submissions")
    .select("*")
    .eq("id", id)
    .eq("request_id", f.request_id)
    .eq("status", "confirmed")
    .maybeSingle();
  if (r.error || !r.data) throw new Error("Choose a confirmed submission for this bounty.");
  return r.data as BountySubmission;
}
async function command(
  c: WalletContext,
  action: string,
  id: string,
  requestId: string,
  payload: unknown,
) {
  const r = await db.rpc("research_bounty_award_command", {
    _action: action,
    _user_id: c.userId,
    _session_id: c.claims.session_id,
    _id: id,
    _request_id: requestId,
    _payload: payload,
  });
  if (r.error || !r.data?.[0])
    throw new Error(
      "Could not save the proposal. Resolve any pending proposal and check the original review window.",
    );
  return r.data[0] as BountyAwardProposal;
}
async function ownProposal(c: WalletContext, id: string) {
  const r = await c.supabase
    .from("research_bounty_award_proposals")
    .select("*")
    .eq("id", id)
    .eq("user_id", c.userId)
    .maybeSingle();
  if (r.error || !r.data) throw new Error("Award proposal not found.");
  const p = r.data as BountyAwardProposal;
  return { row: p, funding: await hostFunding(c, p.request_id, true) };
}
export async function hostReview(c: WalletContext, id: string, page: number) {
  const f = await hostFunding(c, id),
    enabled = process.env["THESIS_BOUNTY_DEVNET_AWARDS_ENABLED"] === "true";
  const [subs, history] = await Promise.all([
    c.supabase
      .from("research_bounty_submissions")
      .select("*")
      .eq("request_id", id)
      .eq("status", "confirmed")
      .order("created_at", { ascending: false })
      .order("id")
      .range(page * 20, page * 20 + 20),
    c.supabase
      .from("research_bounty_award_proposals")
      .select("*")
      .eq("request_id", id)
      .eq("user_id", c.userId)
      .order("created_at", { ascending: false })
      .order("id")
      .limit(100),
  ]);
  if (subs.error || history.error)
    throw new Error("Host review could not load. Check the database rollout and retry.");
  const verified = enabled ? await proof(f, awardRpc()) : null;
  const state = verified?.state ?? f.chain_state;
  const pending = (history.data as BountyAwardProposal[] | null)?.find(
    (p) => p.status === "prepared" || p.status === "submitted",
  );
  const pendingResearch = pending ? await candidate(c, f, pending.submission_id) : null;
  return {
    funding: f,
    pendingResearch,
    state,
    fresh: !!verified,
    enabled,
    canPropose:
      !!verified &&
      !verified.state.cancelled &&
      !verified.state.disputed &&
      !verified.state.reviewLocked &&
      verified.chainTime >= Date.parse(f.deadline) / 1000 &&
      verified.chainTime < Date.parse(f.review_until) / 1000,
    submissions: (subs.data ?? []).slice(0, 20) as BountySubmission[],
    hasMore: (subs.data?.length ?? 0) > 20,
    history: (history.data ?? []) as BountyAwardProposal[],
  };
}
export async function prepareAward(
  c: WalletContext,
  input: { id: string; requestId: string; submissionId: string; slot: number },
) {
  const rpc = awardRpc(),
    f = await hostFunding(c, input.requestId, true),
    s = await candidate(c, f, input.submissionId),
    v = await proof(f, rpc);
  eligibleAward(f, s, v.state, input.slot, v.chainTime);
  const row = await command(c, "prepare", input.id, input.requestId, {
    submissionId: s.id,
    slot: input.slot,
    state: v.state,
  });
  if (row.status !== "prepared" || row.unsigned_wire) return row;
  const wire = await buildAwardWire(rpc, f, s, v.state, input.slot, v.chainTime, v.slot);
  return command(c, "wire", row.id, row.request_id, wire);
}
export async function sendAward(c: WalletContext, id: string, signedWire?: string) {
  const rpc = awardRpc();
  const owned = await ownProposal(c, id);
  const f = owned.funding;
  let row = owned.row;
  if (row.status === "confirmed") return row;
  if (row.status === "expired")
    throw new Error("Prepare a new award proposal after checking its current slot.");
  const v = await proof(f, rpc);
  if (row.status === "prepared") {
    if (!signedWire) throw new Error("Review and sign the award proposal first.");
    eligibleAward(
      f,
      await candidate(c, f, row.submission_id),
      v.state,
      row.slot_index,
      v.chainTime,
    );
    row = await command(
      c,
      "stage",
      row.id,
      row.request_id,
      await authorizeAwardWire(row, f.host_address, signedWire),
    );
  }
  let receipt: Awaited<ReturnType<typeof verifyAwardReceipt>> | null = null;
  try {
    receipt = await verifyAwardReceipt(rpc, f, row);
  } catch {
    /* Not finalized; never replace the staged transaction. */
  }
  if (receipt) return command(c, "confirm", row.id, row.request_id, receipt);
  if (!row.signed_wire) throw new Error("Proposal wire is unavailable.");
  try {
    if (
      (await rpc("sendTransaction", [
        row.signed_wire,
        {
          encoding: "base64",
          skipPreflight: false,
          preflightCommitment: "finalized",
          maxRetries: 0,
        },
      ])) !== row.signature
    )
      throw new Error("Unexpected signature");
  } catch {
    throw new Error(
      "Broadcast is unconfirmed. Check the proposal status before retrying the same transaction.",
    );
  }
  return row;
}
export async function refreshAward(c: WalletContext, id: string) {
  const rpc = awardRpc(),
    { row, funding: f } = await ownProposal(c, id);
  if (row.status === "confirmed" || row.status === "expired") return row;
  await proof(f, rpc);
  if (row.signature) {
    const result = z
      .object({
        value: z
          .array(
            z.object({ err: z.unknown(), confirmationStatus: z.string().nullable() }).nullable(),
          )
          .length(1),
      })
      .parse(
        await rpc("getSignatureStatuses", [[row.signature], { searchTransactionHistory: true }]),
      );
    const s = result.value[0];
    if (s?.confirmationStatus === "finalized") {
      if (s.err !== null) return command(c, "expire", row.id, row.request_id, {});
      return command(c, "confirm", row.id, row.request_id, await verifyAwardReceipt(rpc, f, row));
    }
    if (s) return row;
  }
  if (!row.blockhash) return command(c, "expire", row.id, row.request_id, {});
  const valid = z
    .object({ value: z.boolean() })
    .parse(await rpc("isBlockhashValid", [row.blockhash, { commitment: "finalized" }]));
  return valid.value ? row : command(c, "expire", row.id, row.request_id, {});
}
