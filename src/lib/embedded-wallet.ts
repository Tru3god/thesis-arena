import { Transaction } from "@solana/web3.js";
import { supabase } from "@/integrations/supabase/client";

/** Read only this account's current session; never accept a client-supplied subject. */
export async function externalWalletJwt(userId: string) {
  const [session, verified] = await Promise.all([
    supabase.auth.getSession(),
    supabase.auth.getUser(),
  ]);
  if (
    session.error ||
    verified.error ||
    !session.data.session ||
    session.data.session.user.id !== userId ||
    verified.data.user?.id !== userId ||
    verified.data.user.is_anonymous
  )
    throw new Error("Sign in again before using your wallet.");
  return session.data.session.access_token;
}
export function checkedWalletTransaction(original: Transaction, bytes: Uint8Array) {
  const signed = Transaction.from(bytes);
  if (!signed.serializeMessage().equals(original.serializeMessage()))
    throw new Error("Wallet changed the purchase. Prepare it again.");
  for (const entry of original.signatures) {
    if (
      entry.signature &&
      !signed.signatures
        .find((s) => s.publicKey.equals(entry.publicKey))
        ?.signature?.equals(entry.signature)
    )
      throw new Error("Wallet did not preserve the purchase authorization.");
  }
  if (!signed.verifySignatures()) throw new Error("Wallet returned an invalid purchase signature.");
  return signed;
}
