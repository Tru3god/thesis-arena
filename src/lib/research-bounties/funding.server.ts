import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ownedWallet, type WalletContext } from "@/lib/wallet/identity.server";
import { requireBountyDevnetBackend, prepareBounty, confirmBounty } from "./service.server";
import { buildFundingWire, authorizeFundingWire, fundingSnapshot } from "./funding-chain.server";
import { type BountyFunding, type BountyFundingTransaction } from "./model";
import { z } from "zod";
const db = supabaseAdmin as unknown as SupabaseClient;
export async function fundingStatus(c: WalletContext, requestId: string) {
  const r = await c.supabase
    .from("research_bounty_funding")
    .select("*")
    .eq("request_id", requestId)
    .eq("user_id", c.userId)
    .maybeSingle();
  if (r.error)
    throw new Error("Could not load bounty funding. Check the database rollout and retry.");
  const transactions = await c.supabase
    .from("research_bounty_funding_transactions")
    .select("*")
    .eq("request_id", requestId)
    .eq("user_id", c.userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (transactions.error)
    throw new Error("Could not load funding recovery. Check the database rollout and retry.");
  return {
    funding: r.data as BountyFunding | null,
    transaction: (transactions.data?.[0] ?? null) as BountyFundingTransaction | null,
    enabled: process.env["THESIS_BOUNTY_DEVNET_BACKEND_ENABLED"] === "true",
  };
}
async function command(
  c: WalletContext,
  action: string,
  id: string,
  requestId: string,
  payload: unknown,
) {
  const r = await db.rpc("research_bounty_funding_command", {
    _action: action,
    _user_id: c.userId,
    _session_id: c.claims.session_id,
    _id: id,
    _request_id: requestId,
    _payload: payload,
  });
  if (r.error || !r.data?.[0])
    throw new Error(
      "Could not save funding. Check any pending attempt and confirm that devnet funding is enabled.",
    );
  return r.data[0] as BountyFundingTransaction;
}
async function own(c: WalletContext, id: string) {
  const r = await c.supabase
    .from("research_bounty_funding_transactions")
    .select("*")
    .eq("id", id)
    .eq("user_id", c.userId)
    .maybeSingle();
  if (r.error || !r.data) throw new Error("Funding attempt not found for your account.");
  const row = r.data as BountyFundingTransaction;
  const f = await c.supabase
    .from("research_bounty_funding")
    .select("*")
    .eq("request_id", row.request_id)
    .eq("user_id", c.userId)
    .maybeSingle();
  if (f.error || !f.data || (await ownedWallet(c, "solana")) !== f.data.host_address)
    throw new Error("The original host wallet is required.");
  return { row, funding: f.data as BountyFunding };
}
export async function prepareFunding(
  c: WalletContext,
  input: { id: string; requestId: string; revision: number },
) {
  const rpc = requireBountyDevnetBackend();
  const { funding: f } = await prepareBounty(c, { id: input.requestId, revision: input.revision });
  if (f.funded_at) throw new Error("This bounty is already funded.");
  const row = await command(c, "prepare", input.id, f.request_id, {});
  if (row.status !== "prepared" || row.unsigned_wire) return row;
  return command(c, "wire", row.id, row.request_id, await buildFundingWire(rpc, f));
}
async function confirm(c: WalletContext, row: BountyFundingTransaction) {
  if (!row.signature) throw new Error("Funding has not been signed.");
  const result = await confirmBounty(c, { id: row.request_id, signature: row.signature });
  return command(c, "confirm", row.id, row.request_id, {
    signature: row.signature,
    slot: result.funding.chain_slot,
    confirmedAt: result.funding.funded_at,
  });
}
export async function sendFunding(c: WalletContext, id: string, signedWire?: string) {
  const rpc = requireBountyDevnetBackend(),
    v = await own(c, id);
  let row = v.row;
  if (row.status === "confirmed") return row;
  if (row.status === "expired")
    throw new Error("Review a new funding attempt after checking the existing escrow.");
  const snapshot = await fundingSnapshot(rpc, v.funding);
  if (row.status === "prepared") {
    if (snapshot.escrow || snapshot.vault)
      throw new Error(
        "The escrow already exists. Recover its original receipt; do not deposit again.",
      );
    if (!signedWire) throw new Error("Review and sign the funding transaction first.");
    row = await command(
      c,
      "stage",
      row.id,
      row.request_id,
      await authorizeFundingWire(row, v.funding.host_address, signedWire),
    );
  }
  try {
    return await confirm(c, row);
  } catch {
    /* Unknown receipt is not permission for another deposit. */
  }
  if (snapshot.escrow || snapshot.vault)
    throw new Error(
      "Escrow exists but its receipt is not verified yet. Check status; do not fund again.",
    );
  if (!row.signed_wire) throw new Error("Funding transaction is unavailable.");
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
      "Funding broadcast is unconfirmed. Check status before retrying the same transaction.",
    );
  }
  return row;
}
export async function refreshFunding(c: WalletContext, id: string) {
  const rpc = requireBountyDevnetBackend(),
    { row, funding: f } = await own(c, id);
  if (row.status === "confirmed" || row.status === "expired") return row;
  const snapshot = await fundingSnapshot(rpc, f);
  if (row.signature) {
    const result = z
      .object({
        context: z.object({ slot: z.number().int().nonnegative() }),
        value: z
          .array(
            z.object({ err: z.unknown(), confirmationStatus: z.string().nullable() }).nullable(),
          )
          .length(1),
      })
      .parse(
        await rpc("getSignatureStatuses", [[row.signature], { searchTransactionHistory: true }]),
      );
    const status = result.value[0];
    if (status?.confirmationStatus === "finalized") {
      if (status.err === null) return confirm(c, row);
      if (snapshot.escrow || snapshot.vault)
        throw new Error("Escrow already exists. Recover its original receipt before continuing.");
      return command(c, "expire", row.id, row.request_id, {});
    }
    if (status) return row;
  }
  if (snapshot.escrow || snapshot.vault)
    throw new Error("Escrow already exists. Recover its original receipt; do not fund again.");
  if (!row.blockhash) return command(c, "expire", row.id, row.request_id, {});
  const valid = z
    .object({ context: z.object({ slot: z.number().int().nonnegative() }), value: z.boolean() })
    .parse(await rpc("isBlockhashValid", [row.blockhash, { commitment: "finalized" }]));
  if (valid.value) return row;
  // Observe absence at or after the blockhash-expiration slot; stale RPC state cannot release a deposit.
  const absent = await fundingSnapshot(rpc, f, valid.context.slot);
  if (absent.escrow || absent.vault)
    throw new Error("Escrow exists. Recover its original receipt; do not deposit again.");
  return command(c, "expire", row.id, row.request_id, {});
}
