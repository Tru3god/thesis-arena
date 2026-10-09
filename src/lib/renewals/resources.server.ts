import { z } from "zod";
import { generateAuthorizationSignature } from "@privy-io/server-auth/wallet-api";
import { tipSetting } from "@/lib/tips/env.server";
import { WalletFault } from "@/lib/wallet/errors";
import { renewalPolicy, type RenewalPolicyTerms } from "./policy.server";

const providerId = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const quorumSchema = z.object({
  id: providerId,
  authorization_threshold: z.literal(1),
  authorization_keys: z.array(z.object({ public_key: z.string().min(1).max(1000) })).length(1),
  user_ids: z.array(z.string()).nullable().optional(),
  key_quorum_ids: z.array(z.string()).nullable().optional(),
});
export function renewalConfiguration(requireEnabled = true) {
  if (requireEnabled && tipSetting("THESIS_RENEWAL_AUTHORIZATION_ENABLED") !== "true")
    throw new WalletFault(
      "Renewal authorization is not enabled yet. Your paid access is unchanged.",
    );
  const appId = tipSetting("PRIVY_APP_ID") || tipSetting("VITE_PRIVY_APP_ID");
  const appSecret = tipSetting("PRIVY_APP_SECRET");
  const billingId = tipSetting("PRIVY_BILLING_QUORUM_ID");
  const policyOwnerId = tipSetting("PRIVY_POLICY_OWNER_QUORUM_ID");
  const billingKey = tipSetting("PRIVY_BILLING_AUTHORIZATION_KEY");
  if (
    !appId ||
    !appSecret ||
    !billingKey ||
    !providerId.safeParse(billingId).success ||
    !providerId.safeParse(policyOwnerId).success ||
    billingId === policyOwnerId
  )
    throw new WalletFault("Renewal permissions need server configuration. Contact THESIS support.");
  return { appId, appSecret, billingId: billingId!, policyOwnerId: policyOwnerId!, billingKey };
}
type Configuration = ReturnType<typeof renewalConfiguration>;
function headers(c: Configuration) {
  return {
    "privy-app-id": c.appId,
    Authorization: `Basic ${Buffer.from(`${c.appId}:${c.appSecret}`).toString("base64")}`,
    "Content-Type": "application/json",
  };
}
async function request(
  c: Configuration,
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown,
  signature?: string,
) {
  try {
    return await fetch(`https://api.privy.io/v1/${path}`, {
      method,
      headers: {
        ...headers(c),
        ...(signature ? { "privy-authorization-signature": signature } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new WalletFault(
      "Wallet permission request was interrupted. Check its status before retrying.",
    );
  }
}
export async function readBillingPublicKey(c: Configuration) {
  const quorums = await Promise.all(
    [c.billingId, c.policyOwnerId].map(async (id) => {
      const r = await request(c, `key_quorums/${encodeURIComponent(id)}`, "GET");
      if (!r.ok) throw new WalletFault("Could not verify THESIS permission owners.");
      const q = quorumSchema.parse(await r.json());
      if (q.id !== id || q.user_ids?.length || q.key_quorum_ids?.length)
        throw new WalletFault(
          "THESIS permission owners must each have one dedicated authorization key.",
        );
      return q.authorization_keys[0]!.public_key.replace(/\s/g, "");
    }),
  );
  if (quorums[0] === quorums[1])
    throw new WalletFault("Billing and policy management must use separate keys.");
  return quorums[0]!;
}
export async function createRenewalPolicy(c: Configuration, terms: RenewalPolicyTerms) {
  const p = await renewalPolicy(terms);
  const r = await request(c, "policies", "POST", {
    version: p.version,
    chain_type: p.chainType,
    name: p.name,
    owner_id: p.ownerId,
    rules: p.rules.map((rule) => ({
      name: rule.name,
      method: rule.method,
      action: rule.action,
      conditions: rule.conditions.map((condition) => ({
        field_source: condition.fieldSource,
        field: condition.field,
        operator: condition.operator,
        value: condition.value,
      })),
    })),
  });
  if (!r.ok)
    throw new WalletFault(
      "Could not create restricted renewal permissions. Setup needs review before retrying.",
    );
  return z.object({ id: providerId }).parse(await r.json()).id;
}
export async function createRenewalSigner(
  c: Configuration,
  subscriptionId: string,
  billingPublicKey: string,
) {
  const r = await request(c, "key_quorums", "POST", {
    display_name: `THESIS ${z.string().uuid().parse(subscriptionId)}`,
    authorization_threshold: 1,
    public_keys: [billingPublicKey],
  });
  if (!r.ok)
    throw new WalletFault(
      "Could not create subscription permissions. Setup needs review before retrying.",
    );
  const id = z.object({ id: providerId }).parse(await r.json()).id;
  if (id === c.billingId || id === c.policyOwnerId)
    throw new WalletFault("A separate subscription signer is required.");
  return id;
}
export async function verifyRenewalSignerKey(c: Configuration, signerId: string) {
  providerId.parse(signerId);
  if (signerId === c.billingId || signerId === c.policyOwnerId)
    throw new WalletFault("A separate subscription signer is required.");
  const publicKey = await readBillingPublicKey(c);
  const r = await request(c, `key_quorums/${encodeURIComponent(signerId)}`, "GET");
  if (!r.ok) throw new WalletFault("Could not verify subscription permissions.");
  const q = quorumSchema.parse(await r.json());
  if (
    q.id !== signerId ||
    q.user_ids?.length ||
    q.key_quorum_ids?.length ||
    q.authorization_keys[0]!.public_key.replace(/\s/g, "") !== publicKey
  )
    throw new WalletFault("Subscription signer does not match THESIS billing.");
}
/** Deletes only this subscription's quorum. Never removes all wallet signers. */
export async function revokeRenewalSigner(c: Configuration, signerId: string) {
  providerId.parse(signerId);
  if (signerId === c.billingId || signerId === c.policyOwnerId)
    throw new WalletFault("Cannot revoke a shared permission owner.");
  const path = `key_quorums/${encodeURIComponent(signerId)}`;
  const before = await request(c, path, "GET");
  if (before.status === 404) return;
  if (!before.ok) throw new WalletFault("Could not check renewal revocation. Please retry.");
  await verifyRenewalSignerKey(c, signerId);
  // Official SDK signs the DELETE request; no wallet key extraction or custom signing.
  const signature = generateAuthorizationSignature({
    authorizationPrivateKey: c.billingKey,
    input: {
      version: 1,
      method: "DELETE",
      url: `https://api.privy.io/v1/${path}`,
      body: undefined,
      headers: { "privy-app-id": c.appId },
    },
  });
  const deleted = await request(c, path, "DELETE", undefined, signature);
  if (!deleted.ok && deleted.status !== 404)
    throw new WalletFault(
      "Renewals are stopped in THESIS; provider revocation is pending. Please retry.",
    );
  const after = await request(c, path, "GET");
  if (after.status !== 404)
    throw new WalletFault(
      "Renewals are stopped in THESIS; provider revocation has not been confirmed.",
    );
}
