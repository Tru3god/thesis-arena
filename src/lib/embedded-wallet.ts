import { Transaction } from "@solana/web3.js";
import { supabase } from "@/integrations/supabase/client";

export class WalletAuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WalletAuthError";
  }
}
function jwtPart(part: string | undefined): Record<string, unknown> {
  if (!part) throw new Error("Missing JWT part");
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(decoded, (c) => c.charCodeAt(0))));
}
/** Diagnostics only: Auth getUser and Privy still verify the actual token signatures. */
export function checkWalletJwt(token: string, userId: string, issuer: string, now = Date.now()) {
  let header: Record<string, unknown>, claims: Record<string, unknown>;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error();
    header = jwtPart(parts[0]);
    claims = jwtPart(parts[1]);
  } catch {
    throw new WalletAuthError(
      "invalid_session_token",
      "Your sign-in session could not be read. Sign in again.",
    );
  }
  if (
    !["ES256", "RS256"].includes(String(header["alg"])) ||
    typeof header["kid"] !== "string" ||
    !header["kid"]
  )
    throw new WalletAuthError(
      "wallet_signing_key_unavailable",
      "Your sign-in session uses an older signing key that the wallet provider cannot verify. Retry to refresh it. If this persists, THESIS authentication must be configured to issue publicly verifiable tokens.",
    );
  if (claims["sub"] !== userId || claims["iss"] !== issuer)
    throw new WalletAuthError(
      "wallet_session_identity_mismatch",
      "This sign-in session does not match THESIS wallet authentication. Open THESIS in a new tab and sign in again.",
    );
  const audience = claims["aud"];
  if (
    audience !== "authenticated" &&
    !(Array.isArray(audience) && audience.includes("authenticated"))
  )
    throw new WalletAuthError(
      "wallet_session_audience_mismatch",
      "This session is not eligible for THESIS wallet login. Sign in again.",
    );
  if (typeof claims["exp"] !== "number" || claims["exp"] * 1000 <= now)
    throw new WalletAuthError(
      "wallet_session_expired",
      "Your wallet sign-in session expired. Retry to refresh it.",
    );
}
async function verifiedWalletSession(userId: string) {
  const session = await supabase.auth.getSession();
  if (
    session.error ||
    !session.data.session ||
    session.data.session.user.id !== userId ||
    session.data.session.user.is_anonymous
  )
    throw new WalletAuthError("wallet_sign_in_required", "Sign in again before using your wallet.");
  const token = session.data.session.access_token;
  const verified = await supabase.auth.getUser(token);
  if (verified.error || verified.data.user?.id !== userId || verified.data.user.is_anonymous)
    throw new WalletAuthError("wallet_sign_in_required", "Sign in again before using your wallet.");
  // Do not return a token belonging to an account switched during verification.
  const active = await supabase.auth.getSession();
  if (active.error || active.data.session?.user.id !== userId)
    throw new WalletAuthError(
      "wallet_account_changed",
      "Your account changed. Sign in again before using your wallet.",
    );
  return token;
}
async function refreshWalletSession(userId: string) {
  await verifiedWalletSession(userId);
  const refreshed = await supabase.auth.refreshSession();
  if (refreshed.error || refreshed.data.session?.user.id !== userId)
    throw new WalletAuthError(
      "wallet_refresh_failed",
      "Your session could not be refreshed. Open THESIS in a new tab and sign in again.",
    );
}
/** Only the current verified user's JWT is sent to Privy. Never log or display it. */
export async function externalWalletJwt(
  userId: string,
  options: { refresh?: boolean; refreshLegacy?: boolean } = {},
) {
  if (options.refresh) await refreshWalletSession(userId);
  const issuer = `${import.meta.env["VITE_SUPABASE_URL"]?.replace(/\/$/, "")}/auth/v1`;
  let token = await verifiedWalletSession(userId);
  try {
    checkWalletJwt(token, userId, issuer);
  } catch (e) {
    if (
      options.refresh ||
      !options.refreshLegacy ||
      !(e instanceof WalletAuthError) ||
      !["wallet_signing_key_unavailable", "wallet_session_expired"].includes(e.code)
    )
      throw e;
    // A session issued before key rotation can be valid to Auth but fail Privy JWKS verification.
    // Refresh at most once; never refresh on every SDK synchronization event.
    await refreshWalletSession(userId);
    token = await verifiedWalletSession(userId);
    checkWalletJwt(token, userId, issuer);
  }
  return token;
}
export function walletAuthFailure(error: unknown) {
  if (error instanceof WalletAuthError) return error.message;
  const object = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const candidate = object["privyErrorCode"] ?? object["code"];
  const code =
    typeof candidate === "string" && /^[a-z][a-z0-9_]{1,70}$/i.test(candidate)
      ? ` (${candidate})`
      : "";
  // Provider error messages can contain arbitrary request data. Display only a bounded code.
  return `Wallet authentication failed${code}. Retry wallet login. If it persists, check the Privy JWT issuer, audience and verification key settings.`;
}
export function walletChain(genesis: string | null | undefined) {
  if (genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") return "solana:mainnet" as const;
  if (genesis === "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") return "solana:devnet" as const;
  throw new Error("Payment network is not supported by the embedded wallet.");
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
