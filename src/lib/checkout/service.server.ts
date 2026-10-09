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
} from "@/lib/tips/chain.server";
import { tipSetting } from "@/lib/tips/env.server";
import { displayAtomic } from "@/lib/research-price";
import type { CheckoutInput, CheckoutQuote, CheckoutReceipt } from "./input";
const db = supabaseAdmin as unknown as SupabaseClient;
type Row = {
  id: string;
  payer_id: string;
  creator_id: string;
  payer_address: string;
  kind: string;
  version_id: string | null;
  plan_id: string | null;
  quote: CheckoutQuote;
  message_digest: string;
  signature: string | null;
  status: "quoted" | "confirmed" | "failed";
  subscription_id: string | null;
  expires_at: string;
};
async function readRow(id: string, userId: string) {
  const r = await db
    .from("research_payments")
    .select("*")
    .eq("id", id)
    .eq("payer_id", userId)
    .maybeSingle();
  if (r.error) throw new WalletFault("Research checkout database setup is not complete yet.");
  return r.data as Row | null;
}
export async function prepareResearchPayment(context: WalletContext, input: CheckoutInput) {
  if (tipSetting("THESIS_RESEARCH_CHECKOUT_ENABLED") !== "true")
    throw new WalletFault("Research checkout is not enabled yet.");
  const owner = await ownedWallet(context, "solana");
  const old = await readRow(input.id, context.userId);
  if (old) {
    if (old.kind !== input.kind || (old.version_id ?? old.plan_id) !== input.targetId)
      throw new WalletFault("Payment request already used. Review a new request.");
    if (old.status !== "quoted" || Date.parse(old.expires_at) <= Date.now())
      throw new WalletFault("Check this payment’s status before starting another checkout.");
    return old.quote;
  }
  const caller = context.supabase as SupabaseClient;
  let creatorId: string, amount: string;
  if (input.kind === "premium") {
    const offer = await caller
      .from("research_offers")
      .select("creator_id,amount_atomic,asset_id")
      .eq("id", input.targetId)
      .eq("version_id", input.targetId)
      .maybeSingle();
    if (offer.error || !offer.data || offer.data.asset_id !== "solana-usdc")
      throw new WalletFault("This Premium Thesis is not available for checkout.");
    creatorId = offer.data.creator_id;
    amount = String(offer.data.amount_atomic);
  } else {
    const plan = await caller
      .from("creator_subscription_plans")
      .select("creator_id,amount_atomic")
      .eq("id", input.targetId)
      .maybeSingle();
    if (plan.error || !plan.data)
      throw new WalletFault("Subscription price unavailable. Review again.");
    creatorId = plan.data.creator_id;
    amount = String(plan.data.amount_atomic);
  }
  if (creatorId === context.userId)
    throw new WalletFault("You cannot purchase your own research or subscription.");
  const [wallet, profile] = await Promise.all([
    db
      .from("user_embedded_wallets")
      .select("address")
      .eq("user_id", creatorId)
      .eq("chain_type", "solana")
      .eq("status", "ready")
      .maybeSingle(),
    caller.from("profiles").select("username").eq("id", creatorId).maybeSingle(),
  ]);
  if (wallet.error || !wallet.data || profile.error || !profile.data)
    throw new WalletFault("This creator must open their THESIS wallet before accepting payments.");
  const treasury = treasuryAddress(false);
  const built = await buildTip(
    input.id,
    owner,
    wallet.data.address,
    treasury,
    displayAtomic(amount),
    `THESIS checkout ${input.id}`,
  );
  const quote: CheckoutQuote = {
    ...input,
    creatorId,
    creatorHandle: profile.data.username,
    creatorAddress: wallet.data.address,
    treasuryAddress: treasury,
    ...built.split,
    transfer: built.transfer,
  };
  const saved = await db.rpc("prepare_direct_research_payment", {
    _id: input.id,
    _buyer: context.userId,
    _session: context.claims.session_id,
    _kind: input.kind,
    _target: input.targetId,
    _quote: quote,
    _digest: built.digest,
  });
  if (saved.error)
    throw new WalletFault(
      "Could not prepare checkout. The price may have changed, access may already exist, or another payment may be pending. Refresh your profile or thesis and check pending payments before trying again.",
    );
  return saved.data as CheckoutQuote;
}
export async function readResearchPayment(context: WalletContext, id: string) {
  await ownedWallet(context, "solana");
  const row = await readRow(id, context.userId);
  if (!row) throw new WalletFault("Payment not found for this account.");
  return { status: row.status, signature: row.signature, subscriptionId: row.subscription_id };
}
async function paymentAccess(context: WalletContext, row: Row, status: string) {
  if (status !== "confirmed") return false;
  if (row.kind === "premium") return true;
  const current = await (context.supabase as SupabaseClient).rpc("my_creator_membership", {
    _creator: row.creator_id,
  });
  if (current.error)
    throw new WalletFault(
      "Payment is recorded but membership status could not load. Retry verification, not payment.",
    );
  return current.data?.id === row.subscription_id && current.data?.active === true;
}
export async function verifyResearchPayment(
  context: WalletContext,
  id: string,
  signature: string,
): Promise<CheckoutReceipt> {
  // Keep reconciliation available even when new checkout is disabled.
  const owner = await ownedWallet(context, "solana");
  const row = await readRow(id, context.userId);
  if (!row || row.payer_address !== owner)
    throw new WalletFault("Payment not found for your active wallet.");
  if (row.signature && row.signature !== signature)
    throw new WalletFault("Payment already linked to another signature.");
  if (row.status !== "quoted")
    return {
      status: row.status,
      signature,
      subscriptionId: row.subscription_id,
      accessGranted: await paymentAccess(context, row, row.status),
    };
  await checkNetwork("solana");
  const proof = await sol<TipTransaction | null>("getTransaction", [
    signature,
    { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ]);
  if (!proof)
    return {
      status: "pending",
      signature,
      subscriptionId: row.subscription_id,
      accessGranted: false,
    };
  const status = verifyTipTransaction(proof, row.message_digest, signature);
  const saved = await db.rpc("settle_direct_research_payment", {
    _id: id,
    _buyer: context.userId,
    _session: context.claims.session_id,
    _signature: signature,
    _digest: row.message_digest,
    _status: status,
    _slot: proof.slot,
  });
  if (saved.error)
    throw new WalletFault(
      "The transfer was checked but access could not be recorded. Keep the signature and retry verification, not payment.",
    );
  return {
    status,
    signature,
    subscriptionId: row.subscription_id,
    accessGranted: await paymentAccess(context, row, status),
  };
}
