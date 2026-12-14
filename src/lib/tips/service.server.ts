import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ownedWallet, type WalletContext } from "@/lib/wallet/identity.server";
import { WalletFault } from "@/lib/wallet/errors";
import { sol, checkNetwork } from "@/lib/wallet/chain.server";
import {
  buildTip,
  treasuryAddress,
  verifyTipTransaction,
  type TipTransaction,
} from "./chain.server";
import { tipSplit, type TipQuote, type TipTargetInput } from "./input";

const db = supabaseAdmin as unknown as SupabaseClient;
export type TipRow = {
  id: string;
  thesis_id: string | null;
  payer_id: string;
  creator_id: string;
  creator_handle: string;
  payer_address: string;
  creator_address: string;
  treasury_address: string;
  gross_atomic: string;
  creator_atomic: string;
  platform_atomic: string;
  quote: TipQuote;
  message_digest: string;
  signature: string | null;
  status: "quoted" | "submitted" | "confirmed" | "failed";
  expires_at: string;
};
async function tipRow(id: string, userId: string) {
  const r = await db
    .from("thesis_tips")
    .select("*")
    .eq("id", id)
    .eq("payer_id", userId)
    .maybeSingle();
  if (r.error) throw new WalletFault("Tipping is not configured in the database yet.");
  return r.data as TipRow | null;
}
export async function prepareTip(context: WalletContext, input: TipTargetInput) {
  const treasury = treasuryAddress(),
    owner = await ownedWallet(context, "solana");
  const split = tipSplit(input.amount);
  const previous = await tipRow(input.id, context.userId);
  if (previous) {
    if (
      previous.thesis_id !== (input.thesisId ?? null) ||
      (input.profileId && previous.creator_id !== input.profileId) ||
      String(previous.gross_atomic) !== split.gross
    )
      throw new WalletFault("This tip request has already been used. Review a new tip.");
    if (previous.status !== "quoted")
      throw new WalletFault(
        "This tip has already been sent. Check its transaction instead of sending again.",
      );
    if (Date.parse(previous.expires_at) < Date.now())
      throw new WalletFault("Estimate expired. Review a new tip.");
    return previous.quote;
  }
  let creatorId: string;
  if (input.thesisId) {
    const t = await context.supabase
      .from("theses")
      .select("id,author_id,status,is_demo")
      .eq("id", input.thesisId)
      .maybeSingle();
    if (t.error || !t.data || t.data.is_demo || !["published", "resolved"].includes(t.data.status))
      throw new WalletFault("Only published theses can receive tips.");
    creatorId = t.data.author_id;
  } else {
    const p = await context.supabase
      .from("profiles")
      .select("id")
      .eq("id", input.profileId!)
      .maybeSingle();
    if (p.error || !p.data) throw new WalletFault("Profile not found.");
    creatorId = p.data.id;
  }
  if (creatorId === context.userId) throw new WalletFault("You cannot tip yourself.");
  const [wallet, profile] = await Promise.all([
    db
      .from("user_embedded_wallets")
      .select("address")
      .eq("user_id", creatorId)
      .eq("chain_type", "solana")
      .eq("status", "ready")
      .maybeSingle(),
    context.supabase.from("profiles").select("username").eq("id", creatorId).maybeSingle(),
  ]);
  if (wallet.error || !wallet.data || profile.error || !profile.data)
    throw new WalletFault("This publisher must open their THESIS wallet before receiving tips.");
  const built = await buildTip(input.id, owner, wallet.data.address, treasury, input.amount);
  const quote: TipQuote = {
    id: input.id,
    thesisId: input.thesisId ?? null,
    creatorId: creatorId,
    creatorHandle: profile.data.username,
    creatorAddress: wallet.data.address,
    treasuryAddress: treasury,
    ...built.split,
    transfer: built.transfer,
  };
  const insert = await db.from("thesis_tips").insert({
    id: input.id,
    thesis_id: input.thesisId ?? null,
    payer_id: context.userId,
    creator_id: creatorId,
    creator_handle: profile.data.username,
    payer_address: owner,
    creator_address: wallet.data.address,
    treasury_address: treasury,
    fee_policy: split.feePolicy,
    gross_atomic: split.gross,
    creator_atomic: split.creator,
    platform_atomic: split.platform,
    quote,
    message_digest: built.digest,
    expires_at: new Date(built.transfer.expires).toISOString(),
    session_id: context.claims.session_id,
  });
  if (insert.error) {
    const duplicate = await tipRow(input.id, context.userId);
    if (
      duplicate?.thesis_id === (input.thesisId ?? null) &&
      (!input.profileId || duplicate?.creator_id === input.profileId) &&
      String(duplicate.gross_atomic) === split.gross &&
      duplicate.status === "quoted" &&
      Date.parse(duplicate.expires_at) > Date.now()
    )
      return duplicate.quote;
    throw new WalletFault(
      "Could not prepare the tip. Wait a minute and try again, or check the database setup.",
    );
  }
  return quote;
}
export async function checkTip(context: WalletContext, id: string, signature: string) {
  // Verification remains available after tipping is disabled, so pending funds reconcile.
  const owner = await ownedWallet(context, "solana");
  let row = await tipRow(id, context.userId);
  if (!row || row.payer_address !== owner) throw new WalletFault("Tip not found for this account.");
  if (row.signature && row.signature !== signature)
    throw new WalletFault("This tip is already linked to another transaction.");
  if (row.status === "confirmed" || row.status === "failed")
    return { status: row.status, signature };
  await checkNetwork("solana");
  const result = await sol<TipTransaction | null>("getTransaction", [
    signature,
    { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ]);
  if (!result) return { status: "pending" as const, signature };
  // Validate proof before binding: a mistyped/unrelated signature cannot poison a receipt.
  const status = verifyTipTransaction(result, row.message_digest, signature);
  if (!row.signature) {
    const attached = await db
      .from("thesis_tips")
      .update({ signature, status: "submitted" })
      .eq("id", id)
      .eq("payer_id", context.userId)
      .is("signature", null);
    if (attached.error)
      throw new WalletFault(
        "Could not record this transaction. Keep the signature and retry verification, not payment.",
      );
    row = await tipRow(id, context.userId);
    if (row?.signature !== signature)
      throw new WalletFault("This tip is already linked to another transaction.");
  }
  const saved = await db
    .from("thesis_tips")
    .update({ status, finalized_slot: result.slot, verified_at: new Date().toISOString() })
    .eq("id", id)
    .eq("signature", signature)
    .eq("status", "submitted");
  if (saved.error)
    throw new WalletFault(
      "The transaction is finalized but its receipt could not be saved. Retry verification, not payment.",
    );
  return { status, signature };
}
