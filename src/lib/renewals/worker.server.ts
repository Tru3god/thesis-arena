import { z } from "zod";
import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tipSetting } from "@/lib/tips/env.server";
import { sol, checkNetwork } from "@/lib/wallet/chain.server";
import type { TipTransaction } from "@/lib/tips/chain.server";
import { buildRenewalTransaction, verifyRenewalTransaction } from "./chain.server";
import { verifyBackendRenewalSigner } from "./provider.server";
import {
  renewalConfiguration,
  verifyRenewalSignerKey,
  revokeRenewalSigner,
} from "./resources.server";
import { findRenewalSignature, submitRenewal } from "./billing.server";
const providerId = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
const agreement = z.object({
  fee_policy: z.enum(["legacy-10pct", "usdc-1pct-cap-0.10-v1"]).default("legacy-10pct"),
  id: z.string().uuid(),
  subscription_id: z.string().uuid(),
  amount_atomic: z.string().regex(/^[1-9][0-9]*$/),
  status: z.enum(["disabled", "revocation_pending", "revoked"]),
  consent_state: z.string().nullable(),
  payer_address: z.string(),
  creator_address: z.string(),
  treasury_address: z.string(),
  billing_owner_id: providerId,
  policy_owner_id: providerId,
  provider_wallet_id: providerId,
  provider_signer_id: providerId,
  provider_policy_id: providerId,
});
const work = z.object({
  agreement,
  subscriber_id: z.string().uuid(),
  attempt: z.object({
    id: z.string().uuid(),
    lease_token: z.string().uuid(),
    status: z.enum(["reserved", "uncertain", "submitted", "confirmed", "failed", "cancelled"]),
    signature: z.string().nullable(),
    unsigned_transaction: z.string().nullable(),
    message_digest: z.string().nullable(),
    prepared_slot: z.number().int().positive().nullable(),
  }),
});
type Work = z.infer<typeof work>;
export type RenewalDependencies = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
  verify: (item: Work) => Promise<void>;
  build: typeof buildRenewalTransaction;
  submit: typeof submitRenewal;
  lookup: typeof findRenewalSignature;
  proof: (
    signature: string,
  ) => Promise<(TipTransaction & { meta: { err: unknown; fee?: number } | null }) | null>;
  revoke: (a: z.infer<typeof agreement>) => Promise<void>;
  enabled: () => boolean;
};
function terms(a: Work["agreement"]) {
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
async function dependencies(): Promise<RenewalDependencies> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as SupabaseClient;
  return {
    rpc: async (name, args) => {
      const r = await db.rpc(name, args);
      if (r.error) throw new Error("Renewal database operation unavailable.");
      return r.data;
    },
    enabled: () => tipSetting("THESIS_RENEWALS_ENABLED") === "true",
    verify: async (w) => {
      const c = renewalConfiguration(false),
        a = w.agreement;
      if (
        a.billing_owner_id !== c.billingId ||
        a.policy_owner_id !== c.policyOwnerId ||
        a.status !== "disabled" ||
        a.consent_state !== "authorized"
      )
        throw new Error("Renewal permission changed.");
      await verifyRenewalSignerKey(c, a.provider_signer_id);
      await verifyBackendRenewalSigner(w.subscriber_id, {
        ...terms(a),
        walletId: a.provider_wallet_id,
        signerId: a.provider_signer_id,
        policyId: a.provider_policy_id,
      });
    },
    build: buildRenewalTransaction,
    submit: submitRenewal,
    lookup: findRenewalSignature,
    proof: async (signature) => {
      await checkNetwork("solana");
      return sol("getTransaction", [
        signature,
        { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]);
    },
    revoke: async (a) => {
      const c = renewalConfiguration(false);
      if (a.billing_owner_id !== c.billingId || a.policy_owner_id !== c.policyOwnerId)
        throw new Error("Permission owner changed.");
      await revokeRenewalSigner(c, a.provider_signer_id);
    },
  };
}
/** Reconciliation is available even with new charges disabled or membership cancelled. */
export async function reconcileRenewal(w: Work, d: RenewalDependencies) {
  let signature = w.attempt.signature;
  if (!signature) signature = await d.lookup(w.agreement.provider_wallet_id, w.attempt.id);
  if (!signature) return "pending";
  await d.rpc("record_subscription_renewal_signature", {
    _id: w.attempt.id,
    _signature: signature,
  });
  const proof = await d.proof(signature);
  if (!proof) return "pending";
  if (!w.attempt.unsigned_transaction || !w.attempt.message_digest || !w.attempt.prepared_slot)
    throw new Error("Submission identity missing.");
  const result = verifyRenewalTransaction(
    proof,
    w.attempt.unsigned_transaction,
    w.attempt.message_digest,
    signature,
    w.attempt.prepared_slot,
  );
  await d.rpc("settle_subscription_renewal", {
    _id: w.attempt.id,
    _signature: signature,
    _digest: w.attempt.message_digest,
    _result: result,
    _slot: proof.slot,
  });
  return result;
}
/** Bounded batches; no logs, no raw upstream errors or private metadata in HTTP responses. */
export async function runRenewalWorker(d?: RenewalDependencies) {
  d ??= await dependencies();
  const queue = z
    .object({ enabled: z.boolean(), pending: z.array(work), revocations: z.array(agreement) })
    .parse(await d.rpc("subscription_renewal_work"));
  const report = {
    chargingEnabled: d.enabled() && queue.enabled,
    revoked: 0,
    submitted: 0,
    confirmed: 0,
    failed: 0,
    pending: 0,
    deferred: 0,
    errors: 0,
  };
  for (const a of queue.revocations) {
    try {
      await d.revoke(a);
      await d.rpc("worker_mark_subscription_renewal_revoked", {
        _id: a.id,
        _signer: a.provider_signer_id,
      });
      report.revoked++;
    } catch {
      report.errors++;
    } finally {
      try {
        await d.rpc("touch_subscription_renewal_revocation", { _id: a.id });
      } catch {
        report.errors++;
      }
    }
  }
  for (const w of queue.pending) {
    try {
      const result = await reconcileRenewal(w, d);
      report[result]++;
    } catch {
      report.errors++;
    } finally {
      // Rotate unresolved records so one outage cannot starve the rest of the queue.
      try {
        await d.rpc("touch_subscription_renewal_check", { _id: w.attempt.id });
      } catch {
        report.errors++;
      }
    }
  }
  if (!report.chargingEnabled) return report;
  // One new charge per invocation bounds latency, RPC usage and blast radius.
  const claim = await d.rpc("claim_subscription_renewal", { _token: crypto.randomUUID() });
  if (claim === null) return report;
  const w = work.parse(claim);
  let armed = false;
  try {
    if (w.agreement.fee_policy !== "usdc-1pct-cap-0.10-v1") {
      await d.rpc("defer_subscription_renewal", {
        _id: w.attempt.id,
        _token: w.attempt.lease_token,
      });
      report.deferred++;
      return report;
    }
    await d.verify(w);
    const built = await d.build(terms(w.agreement));
    if (!d.enabled()) {
      await d.rpc("defer_subscription_renewal", {
        _id: w.attempt.id,
        _token: w.attempt.lease_token,
      });
      report.deferred++;
      return report;
    }
    armed =
      (await d.rpc("arm_subscription_renewal", {
        _id: w.attempt.id,
        _token: w.attempt.lease_token,
        _transaction: built.transaction,
        _digest: built.digest,
        _slot: built.preparedSlot,
      })) === true;
    if (!armed) return report;
    const signature = await d.submit(
      w.agreement.provider_wallet_id,
      w.attempt.id,
      built.transaction,
    );
    report.submitted++;
    await d.rpc("record_subscription_renewal_signature", {
      _id: w.attempt.id,
      _signature: signature,
    });
    const pending: Work = {
      ...w,
      attempt: {
        ...w.attempt,
        status: "submitted",
        signature,
        unsigned_transaction: built.transaction,
        message_digest: built.digest,
        prepared_slot: built.preparedSlot,
      },
    };
    const result = await reconcileRenewal(pending, d);
    report[result]++;
  } catch {
    // Once armed, a request may have reached Privy even if no response was received.
    if (armed) {
      report.pending++;
      report.errors++;
    } else {
      await d.rpc("defer_subscription_renewal", {
        _id: w.attempt.id,
        _token: w.attempt.lease_token,
      });
      report.deferred++;
    }
  }
  return report;
}
export function authorizedRenewalJob(request: Request, secret: string | undefined) {
  if (!secret || secret.length < 32) return false;
  const supplied = request.headers.get("authorization");
  if (!supplied || supplied.length > 1024) return false;
  return timingSafeEqual(
    createHash("sha256").update(supplied).digest(),
    createHash("sha256").update(`Bearer ${secret}`).digest(),
  );
}
export async function handleRenewalJob(request: Request) {
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };
  if (request.method !== "POST")
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...headers, Allow: "POST" },
    });
  if (!authorizedRenewalJob(request, tipSetting("THESIS_RENEWAL_JOB_SECRET")))
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
  try {
    return new Response(JSON.stringify(await runRenewalWorker()), { status: 200, headers });
  } catch {
    return new Response(
      JSON.stringify({
        error:
          "Renewal worker unavailable. Existing submissions will be reconciled; do not retry payments manually.",
      }),
      { status: 503, headers },
    );
  }
}
