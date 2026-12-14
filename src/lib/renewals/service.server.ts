import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { activeUser, type WalletContext } from "@/lib/wallet/identity.server";
import { WalletFault } from "@/lib/wallet/errors";
import { treasuryAddress } from "@/lib/tips/chain.server";
import { tipSetting } from "@/lib/tips/env.server";
import { verifyProviderRenewalSigner, verifyProviderRenewalPolicy } from "./provider.server";
import {
  createRenewalPolicy,
  createRenewalSigner,
  readBillingPublicKey,
  renewalConfiguration,
  revokeRenewalSigner,
  verifyRenewalSignerKey,
} from "./resources.server";
import type { RenewalPolicyTerms } from "./policy.server";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const recordSchema = z.object({
  fee_policy: z.enum(["legacy-10pct", "usdc-1pct-cap-0.10-v1"]).default("legacy-10pct"),
  subscription_id: z.string().uuid(),
  amount_atomic: z.union([z.string(), z.number().safe().int()]).transform(String),
  status: z.enum(["disabled", "revocation_pending", "revoked"]),
  consent_state: z.enum(["reserved", "policy_recorded", "ready", "authorized"]),
  payer_address: z.string(),
  creator_address: z.string(),
  treasury_address: z.string(),
  billing_owner_id: id,
  policy_owner_id: id,
  provision_token: z.string().uuid(),
  provider_wallet_id: id,
  provider_signer_id: id.nullable(),
  provider_policy_id: id.nullable(),
  provisionNeeded: z.boolean().optional(),
});
type Record = z.infer<typeof recordSchema>;
async function database() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}
function ownership(c: WalletContext, subscriptionId: string) {
  return {
    _buyer: c.userId,
    _session: z.string().uuid().parse(c.claims.session_id),
    _subscription: subscriptionId,
  };
}
function terms(a: Record): RenewalPolicyTerms {
  return {
    subscriptionId: a.subscription_id,
    payer: a.payer_address,
    creator: a.creator_address,
    treasury: a.treasury_address,
    amountAtomic: a.amount_atomic,
    feePolicy: a.fee_policy,
    policyOwnerId: a.policy_owner_id,
  };
}
async function readRecord(c: WalletContext, subscriptionId: string) {
  await activeUser(c);
  const r = await (
    await database()
  ).rpc("read_subscription_renewal_consent", ownership(c, subscriptionId));
  if (r.error)
    throw new WalletFault("Could not read your renewal permission. Sign in again or retry.");
  return r.data === null ? null : recordSchema.parse(r.data);
}
export async function readRenewal(c: WalletContext, subscriptionId: string) {
  await activeUser(c);
  const r = await c.supabase.rpc("my_subscription_renewal_status", {
    _subscription_id: subscriptionId,
  });
  if (r.error) throw new WalletFault("Could not read your renewal status. Please retry.");
  const status = z
    .object({
      feePolicy: z.enum(["legacy-10pct", "usdc-1pct-cap-0.10-v1"]).optional(),
      enabled: z.boolean(),
      nextDue: z.string().nullable().optional(),
      lastPayment: z
        .enum(["reserved", "uncertain", "submitted", "confirmed", "failed", "cancelled"])
        .nullable()
        .optional(),
      status: z.enum(["disabled", "revocation_pending", "revoked"]),
      consentState: z.enum(["reserved", "policy_recorded", "ready", "authorized"]).nullable(),
      amountAtomic: z.string().regex(/^[1-9][0-9]*$/),
      authorizedAt: z.string().nullable(),
    })
    .parse(r.data);
  return {
    ...status,
    enabled:
      status.enabled &&
      status.feePolicy !== "legacy-10pct" &&
      tipSetting("THESIS_RENEWALS_ENABLED") === "true",
    available: tipSetting("THESIS_RENEWAL_AUTHORIZATION_ENABLED") === "true",
  };
}
export async function prepareRenewal(c: WalletContext, subscriptionId: string, token: string) {
  await activeUser(c);
  const config = renewalConfiguration();
  // Verify configuration before reserving. No provider resource is created here.
  const publicKey = await readBillingPublicKey(config);
  const db = await database();
  const reserved = await db.rpc("prepare_subscription_renewal_consent_v2", {
    ...ownership(c, subscriptionId),
    _token: token,
    _treasury: treasuryAddress(false),
    _billing: config.billingId,
    _policy_owner: config.policyOwnerId,
  });
  if (reserved.error)
    throw new WalletFault(
      "Could not record consent. Check that your paid membership is active and retry.",
    );
  let a = recordSchema.parse(reserved.data);
  if (a.billing_owner_id !== config.billingId || a.policy_owner_id !== config.policyOwnerId)
    throw new WalletFault("Renewal configuration changed. Contact THESIS support.");
  if (a.provisionNeeded) {
    // Each POST runs once per reserved agreement. A timeout or missing write is not
    // blindly retried; unattached resources require operator reconciliation.
    const policyId = await createRenewalPolicy(config, terms(a));
    const recordedPolicy = await db.rpc("record_subscription_renewal_resource", {
      ...ownership(c, subscriptionId),
      _token: token,
      _kind: "policy",
      _id: policyId,
    });
    if (recordedPolicy.error)
      throw new WalletFault(
        "Permission setup was interrupted. Contact THESIS support before trying again.",
      );
    const signerId = await createRenewalSigner(config, subscriptionId, publicKey);
    const recordedSigner = await db.rpc("record_subscription_renewal_resource", {
      ...ownership(c, subscriptionId),
      _token: token,
      _kind: "signer",
      _id: signerId,
    });
    if (recordedSigner.error) {
      // Cancellation may have won the parent lock. Newly created, never-attached
      // permission is revoked without touching any existing wallet permissions.
      try {
        await revokeRenewalSigner(config, signerId);
      } catch {
        /* Unattached orphan needs operator review. */
      }
      throw new WalletFault(
        "Permission setup was interrupted. Contact THESIS support before trying again.",
      );
    }
    a = (await readRecord(c, subscriptionId))!;
  }
  if (
    a.status !== "disabled" ||
    !["ready", "authorized"].includes(a.consent_state) ||
    !a.provider_signer_id ||
    !a.provider_policy_id
  )
    throw new WalletFault(
      "Permission setup needs reconciliation. Contact THESIS support; do not authorize another signer.",
    );
  await verifyRenewalSignerKey(config, a.provider_signer_id);
  await verifyProviderRenewalPolicy({ ...terms(a), policyId: a.provider_policy_id });
  return {
    address: a.payer_address,
    signerId: a.provider_signer_id,
    policyId: a.provider_policy_id,
    amountAtomic: a.amount_atomic,
    feePolicy: a.fee_policy,
    alreadyAuthorized: a.consent_state === "authorized",
  };
}
export async function confirmRenewal(c: WalletContext, subscriptionId: string) {
  const config = renewalConfiguration();
  const a = await readRecord(c, subscriptionId);
  if (
    !a ||
    a.status !== "disabled" ||
    !a.provider_signer_id ||
    !a.provider_policy_id ||
    !["ready", "authorized"].includes(a.consent_state)
  )
    throw new WalletFault("An active restricted renewal permission is required.");
  if (a.billing_owner_id !== config.billingId || a.policy_owner_id !== config.policyOwnerId)
    throw new WalletFault("Renewal configuration changed. Contact THESIS support.");
  await verifyRenewalSignerKey(config, a.provider_signer_id);
  await verifyProviderRenewalSigner(c, {
    ...terms(a),
    walletId: a.provider_wallet_id,
    signerId: a.provider_signer_id,
    policyId: a.provider_policy_id,
  });
  const r = await (
    await database()
  ).rpc("confirm_subscription_renewal_consent", ownership(c, subscriptionId));
  if (r.error)
    throw new WalletFault(
      "Could not confirm renewal consent. Check membership and retry verification.",
    );
  return true;
}
export async function stopRenewal(c: WalletContext, subscriptionId: string) {
  await activeUser(c);
  const db = await database();
  // Stop the database first even if provider configuration/network is unavailable.
  const stopped = await db.rpc("stop_subscription_renewal_consent", ownership(c, subscriptionId));
  if (stopped.error) throw new WalletFault("Could not stop your renewal permission. Please retry.");
  const a = await readRecord(c, subscriptionId);
  if (!a || a.status === "revoked") return { revoked: true };
  if (a.status !== "revocation_pending" || !a.provider_signer_id)
    throw new WalletFault("Renewal permission state needs review.");
  const config = renewalConfiguration(false);
  if (a.billing_owner_id !== config.billingId || a.policy_owner_id !== config.policyOwnerId)
    throw new WalletFault(
      "Renewals are stopped in THESIS; provider revocation needs support after a configuration change.",
    );
  await revokeRenewalSigner(config, a.provider_signer_id);
  const r = await db.rpc("mark_subscription_renewal_revoked", {
    ...ownership(c, subscriptionId),
    _signer: a.provider_signer_id,
  });
  if (r.error)
    throw new WalletFault("Provider permission was revoked. Retry to finish recording revocation.");
  return { revoked: true };
}
