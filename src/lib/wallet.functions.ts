import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { WalletChallenge } from "./wallet-proof.server";

async function commerceSession(context: {
  userId: string;
  claims: Record<string, unknown>;
  supabase: {
    auth: {
      getUser: (token: string) => Promise<{
        data: { user: { id: string; is_anonymous?: boolean } | null };
        error: unknown;
      }>;
    };
  };
}) {
  const token = getRequest().headers.get("authorization")?.slice(7);
  if (!token) throw new Error("Sign in before verifying a wallet.");
  const r = await context.supabase.auth.getUser(token);
  if (r.error || !r.data.user || r.data.user.id !== context.userId || r.data.user.is_anonymous)
    throw new Error("Sign in again before using wallet verification.");
  return {
    userId: context.userId,
    sessionId: z.string().uuid().parse(context.claims["session_id"]),
  };
}
export const beginWalletVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: unknown) =>
    z
      .object({ wallet: z.string().min(32).max(44) })
      .strict()
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const session = await commerceSession(context);
    const { canonicalWallet, walletConfiguration } = await import("./wallet-proof.server");
    canonicalWallet(data.wallet);
    const config = walletConfiguration(process.env);
    const { randomUUID, randomBytes } = await import("node:crypto");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const r = await supabaseAdmin.rpc("begin_wallet_challenge", {
      _id: randomUUID(),
      _user_id: session.userId,
      _session_id: session.sessionId,
      _chain: config.genesis,
      _origin: config.origin,
      _wallet: data.wallet,
      _nonce: randomBytes(32).toString("hex"),
    });
    if (r.error || !r.data?.[0])
      throw new Error("Could not create a wallet challenge. Retry later or sign in again.");
    const c = r.data[0];
    return { id: c.id, message: c.message, wallet: c.wallet, expiresAt: c.expires_at };
  });
export const confirmWalletVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: unknown) =>
    z
      .object({ challengeId: z.string().uuid(), signature: z.string().min(64).max(100) })
      .strict()
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    const session = await commerceSession(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const r = await supabaseAdmin.rpc("read_wallet_challenge", {
      _id: data.challengeId,
      _user_id: session.userId,
      _session_id: session.sessionId,
    });
    if (r.error || !r.data?.[0])
      throw new Error("Wallet challenge expired or was already used. Request a new one.");
    const { verifyWalletProof, walletConfiguration } = await import("./wallet-proof.server");
    const signatureDigest = verifyWalletProof(
      r.data[0] as WalletChallenge,
      data.signature,
      walletConfiguration(process.env),
    );
    const result = await supabaseAdmin.rpc("confirm_wallet_challenge", {
      _id: data.challengeId,
      _user_id: session.userId,
      _session_id: session.sessionId,
      _signature_digest: signatureDigest,
    });
    if (result.error || !result.data)
      throw new Error(
        "Could not verify this wallet. It may already belong to another account, or the challenge was used.",
      );
    return { verified: true, wallet: r.data[0].wallet };
  });
// No purchase/signing endpoint: create_purchase_intent is a backend-only building block.
// A reviewed signer must resolve an approved deployment and authenticated intent server-side.
