import { WalletFault } from "./errors";
import { PrivyClient } from "@privy-io/server-auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Family } from "./networks";
export type WalletContext = {
  userId: string;
  claims: { session_id?: unknown };
  supabase: SupabaseClient;
};
export async function activeUser(context: WalletContext) {
  const { data, error } = await context.supabase.auth.getUser();
  if (
    error ||
    !data.user ||
    data.user.id !== context.userId ||
    !data.user.email ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new WalletFault("Sign in again with your verified THESIS account.");
  z.string().uuid().parse(context.claims.session_id);
  return data.user;
}
export async function providerWallets(context: WalletContext) {
  await activeUser(context);
  const id = process.env["VITE_PRIVY_APP_ID"] || process.env["PRIVY_APP_ID"],
    secret = process.env["PRIVY_APP_SECRET"];
  if (!id || !secret) throw new WalletFault("Wallet provider is not configured.");
  const user = await new PrivyClient(id, secret).getUserByCustomAuthId(context.userId);
  if (
    !user ||
    !user.linkedAccounts.some((a) => a.type === "custom_auth" && a.customUserId === context.userId)
  )
    throw new WalletFault("Wallet account is not linked to THESIS.");
  const wallets = user.linkedAccounts.filter(
    (a) =>
      a.type === "wallet" &&
      a.walletClientType === "privy" &&
      a.connectorType === "embedded" &&
      (a.chainType === "solana" || a.chainType === "ethereum"),
  );
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  const rows: { family: Family; address: string }[] = [];
  for (const w of wallets) {
    if (w.type !== "wallet" || (w.hdWalletIndex ?? 0) !== 0) continue;
    const family = w.chainType as Family;
    const result = await db.rpc("record_embedded_wallet_metadata", {
      _user_id: context.userId,
      _session_id: context.claims.session_id,
      _privy_user_id: user.id,
      _wallet_id: w.id ?? null,
      _chain_type: family,
      _address: w.address,
    });
    if (result.error)
      throw new WalletFault("Could not securely link your wallet. Contact THESIS support.");
    rows.push({ family, address: w.address });
  }
  return rows;
}
export async function ownedWallet(context: WalletContext, family: Family) {
  await activeUser(context);
  const result = await context.supabase.rpc("read_embedded_wallet_metadata");
  if (result.error)
    throw new WalletFault("Could not verify your active wallet session. Sign in again.");
  const row = (result.data as { chain_type: Family; address: string }[] | null)?.find(
    (w) => w.chain_type === family,
  );
  if (!row) throw new WalletFault("Your wallet is still being created.");
  return row.address;
}
