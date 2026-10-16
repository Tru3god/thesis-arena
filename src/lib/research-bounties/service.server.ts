import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ownedWallet, type WalletContext } from "@/lib/wallet/identity.server";
import {
  bountyAddresses,
  bountyRpc,
  fundingInstruction,
  verifyBountyFunding,
} from "./chain.server";
import { BOUNTY_GENESIS, bountyPhase, bountyAccounting, type BountyFunding } from "./model";
const db = supabaseAdmin as unknown as SupabaseClient;
export function requireBountyDevnetBackend() {
  if (process.env["THESIS_BOUNTY_DEVNET_BACKEND_ENABLED"] !== "true")
    throw new Error("Research bounty funding is not available yet.");
  const endpoint = process.env["THESIS_BOUNTY_DEVNET_RPC_URL"];
  if (!endpoint) throw new Error("Research bounty verification is not configured.");
  return bountyRpc(endpoint, fetch, process.env["THESIS_ESCROW_DEVNET_RPC_URL"]);
}
export async function prepareBounty(
  context: WalletContext,
  input: { id: string; revision: number },
) {
  const rpc = requireBountyDevnetBackend();
  if ((await rpc("getGenesisHash", [])) !== BOUNTY_GENESIS)
    throw new Error("Bounty funding requires the configured Solana devnet.");
  const host = await ownedWallet(context, "solana");
  const addresses = await bountyAddresses(host, input.id);
  const result = await db.rpc("prepare_research_bounty_funding", {
    _user_id: context.userId,
    _session_id: context.claims.session_id,
    _request_id: input.id,
    _revision: input.revision,
    _host: host,
    _escrow: addresses.escrow,
    _vault: addresses.vault,
  });
  if (result.error || !result.data?.[0])
    throw new Error(
      "Could not prepare funding. Reload the bounty draft and check its deadline. Funding may still be disabled.",
    );
  const row = result.data[0] as BountyFunding;
  // The database freezes the exact brief/revision before any signing is possible.
  return { funding: row, instruction: await fundingInstruction(row), phase: bountyPhase(row) };
}
export async function confirmBounty(
  context: WalletContext,
  input: { id: string; signature: string },
) {
  const rpc = requireBountyDevnetBackend(),
    host = await ownedWallet(context, "solana");
  const result = await (context.supabase as SupabaseClient)
    .from("research_bounty_funding")
    .select("*")
    .eq("request_id", input.id)
    .eq("user_id", context.userId)
    .maybeSingle();
  if (result.error || !result.data || result.data.host_address !== host)
    throw new Error("Funding request not found for this wallet.");
  const row = result.data as BountyFunding;
  if (row.funding_signature && row.funding_signature !== input.signature)
    throw new Error(
      "This request already has a funding receipt. Refresh its existing transaction.",
    );
  let evidence: Awaited<ReturnType<typeof verifyBountyFunding>>;
  try {
    evidence = await verifyBountyFunding(row, input.signature, rpc);
  } catch {
    throw new Error(
      "Funding has not been verified as finalized. No request was opened. Retry the same transaction; do not fund it again.",
    );
  }
  const recorded = await db.rpc("record_research_bounty_funding", {
    _user_id: context.userId,
    _session_id: context.claims.session_id,
    _request_id: input.id,
    _signature: input.signature,
    _slot: evidence.slot,
    _funded_at: evidence.fundedAt,
    _state: evidence.state,
  });
  if (recorded.error || !recorded.data?.[0])
    throw new Error(
      "The verified receipt could not be saved. Retry the same transaction; do not fund it again.",
    );
  const funding = recorded.data[0] as BountyFunding;
  return { funding, phase: bountyPhase(funding), accounting: bountyAccounting(evidence.state) };
}
