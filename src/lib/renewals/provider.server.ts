import { PrivyClient } from "@privy-io/server-auth";
import { WalletFault } from "@/lib/wallet/errors";
import { activeUser, type WalletContext } from "@/lib/wallet/identity.server";
import { renewalPolicy, verifyRenewalPolicy, type RenewalPolicyTerms } from "./policy.server";
import { z } from "zod";
import { tipSetting } from "@/lib/tips/env.server";

/** Read-only verification; never creates, attaches or authorizes a signer. */
export async function verifyProviderRenewalSigner(
  context: WalletContext,
  terms: RenewalPolicyTerms & {
    walletId: string;
    signerId: string;
    policyId: string;
  },
) {
  await activeUser(context);
  return verifyBackendRenewalSigner(context.userId, terms);
}

/** Scheduled renewals use previously recorded consent, not a live browser session. */
export async function verifyBackendRenewalSigner(
  userId: string,
  terms: RenewalPolicyTerms & { walletId: string; signerId: string; policyId: string },
) {
  const appId = tipSetting("PRIVY_APP_ID") || tipSetting("VITE_PRIVY_APP_ID");
  const appSecret = tipSetting("PRIVY_APP_SECRET");
  if (!appId || !appSecret) throw new WalletFault("Wallet provider is not configured.");
  const client = new PrivyClient(appId, appSecret);
  try {
    const user = await client.getUserByCustomAuthId(userId);
    if (
      !user?.linkedAccounts.some((a) => a.type === "custom_auth" && a.customUserId === userId) ||
      !user.linkedAccounts.some(
        (a) =>
          a.type === "wallet" &&
          a.id === terms.walletId &&
          a.address === terms.payer &&
          a.chainType === "solana" &&
          a.walletClientType === "privy" &&
          a.connectorType === "embedded" &&
          (a.hdWalletIndex ?? 0) === 0,
      )
    )
      throw new WalletFault("Wallet account is not linked to THESIS.");
    const wallet = await client.walletApi.getWallet({ id: terms.walletId });
    const signers = wallet.additionalSigners?.filter((s) => s.signerId === terms.signerId);
    if (
      wallet.id !== terms.walletId ||
      wallet.address !== terms.payer ||
      wallet.chainType !== "solana" ||
      signers?.length !== 1 ||
      signers[0]?.overridePolicyIds?.length !== 1 ||
      signers[0].overridePolicyIds[0] !== terms.policyId
    )
      throw new WalletFault("Restricted renewal signer is not attached to your wallet.");
    await verifyProviderRenewalPolicy(terms);
    return { walletId: wallet.id, signerId: terms.signerId, policyId: terms.policyId };
  } catch (error) {
    // Never expose upstream responses, credentials, request headers or user tokens.
    if (error instanceof WalletFault) throw error;
    throw new WalletFault("Could not verify renewal permissions. Please retry.");
  }
}

/** Verify the exact policy before asking the user to attach it. */
export async function verifyProviderRenewalPolicy(
  terms: RenewalPolicyTerms & { policyId: string },
) {
  const appId = tipSetting("PRIVY_APP_ID") || tipSetting("VITE_PRIVY_APP_ID");
  const appSecret = tipSetting("PRIVY_APP_SECRET");
  if (!appId || !appSecret) throw new WalletFault("Wallet provider is not configured.");
  try {
    // The old SDK omits policy ownership from its typed response. Read the official REST
    // resource rather than assuming app-secret-mutable policies are protected.
    const result = await fetch(
      `https://api.privy.io/v1/policies/${encodeURIComponent(terms.policyId)}`,
      {
        headers: {
          "privy-app-id": appId,
          Authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}`,
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!result.ok) throw new WalletFault("Could not verify renewal permissions. Please retry.");
    const condition = z
      .object({
        field_source: z.string(),
        field: z.string(),
        operator: z.string(),
        value: z.union([z.string(), z.number(), z.array(z.string())]),
      })
      .strict();
    const policy = z
      .object({
        id: z.string(),
        version: z.string(),
        chain_type: z.string(),
        owner_id: z.string().nullable(),
        rules: z.array(
          z
            .object({ method: z.string(), action: z.string(), conditions: z.array(condition) })
            .passthrough(),
        ),
      })
      .passthrough()
      .parse(await result.json());
    if (policy.id !== terms.policyId)
      throw new WalletFault("Unexpected renewal permission record.");
    verifyRenewalPolicy(
      {
        version: policy.version,
        chainType: policy.chain_type,
        ownerId: policy.owner_id,
        rules: policy.rules.map((r) => ({
          method: r.method,
          action: r.action,
          conditions: r.conditions.map((c) => ({
            fieldSource: c.field_source,
            field: c.field,
            operator: c.operator,
            value: c.value,
          })),
        })),
      },
      await renewalPolicy(terms),
    );
  } catch (error) {
    if (error instanceof WalletFault) throw error;
    throw new WalletFault("Could not verify renewal permissions. Please retry.");
  }
}
