import { savedPaymentSplit } from "@/lib/payment-fees";
import { useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WalletContext } from "./wallet/context";
import { Button } from "./ui/button";
import { displayAtomic } from "@/lib/research-price";
import {
  readRenewalStatus,
  prepareRenewalConsent,
  confirmRenewalConsent,
  stopRenewalConsent,
} from "@/lib/renewals/functions";
import type { WalletResult } from "@/lib/wallet/errors";
function unwrap<T>(r: WalletResult<T>): T {
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
export function RenewalConsent({
  subscriptionId,
  viewerId,
  active,
}: {
  subscriptionId: string;
  viewerId: string;
  active: boolean;
}) {
  const client = useQueryClient();
  const wallet = useContext(WalletContext);
  const [agreed, setAgreed] = useState(false);
  const [requestId] = useState(() => (typeof window !== "undefined" ? crypto.randomUUID() : ""));
  const key = ["renewal-status", subscriptionId, viewerId];
  const status = useQuery({
    queryKey: key,
    queryFn: async () => unwrap(await readRenewalStatus({ data: { subscriptionId } })),
    enabled: typeof window !== "undefined",
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30000,
  });
  const authorize = useMutation({
    mutationFn: async () => {
      if (!agreed || wallet?.status !== "ready" || !wallet.authorizeRenewal)
        throw new Error("Open your wallet and review consent first.");
      const permission = unwrap(
        await prepareRenewalConsent({
          data: { subscriptionId, requestId, acknowledgement: "monthly-solana-usdc-v1" },
        }),
      );
      if (!permission.alreadyAuthorized) {
        // Recover a completed attachment whose confirm response was lost before
        // attempting another provider mutation.
        const recovered = await confirmRenewalConsent({ data: { subscriptionId } });
        if (!recovered.ok) await wallet.authorizeRenewal(permission);
      }
      unwrap(await confirmRenewalConsent({ data: { subscriptionId } }));
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const verify = useMutation({
    mutationFn: async () => unwrap(await confirmRenewalConsent({ data: { subscriptionId } })),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const stop = useMutation({
    mutationFn: async () => unwrap(await stopRenewalConsent({ data: { subscriptionId } })),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  if (status.isPending) return <p role="status">Checking renewal permissions…</p>;
  if (status.isError)
    return (
      <p role="alert">
        Could not load renewal permissions.{" "}
        <Button variant="outline" onClick={() => void status.refetch()}>
          Retry
        </Button>
      </p>
    );
  const s = status.data;
  const busy = authorize.isPending || verify.isPending || stop.isPending;
  if (s.status === "revoked")
    return <p role="status">Renewal permission revoked. Automatic charging is disabled.</p>;
  if (s.status === "revocation_pending")
    return (
      <div className="space-y-3 border rounded-md p-4">
        <p>Renewals are stopped in THESIS. Provider revocation is pending.</p>
        <Button disabled={busy} onClick={() => stop.mutate()}>
          {stop.isPending ? "Revoking…" : "Retry permission revocation"}
        </Button>
        {stop.isError && <p role="alert">{stop.error.message}</p>}
      </div>
    );
  const split = savedPaymentSplit(s.amountAtomic, s.feePolicy ?? "legacy-10pct");
  if (!s.available && !s.consentState) return null;
  if (!active && !s.consentState) return null;
  return (
    <section className="space-y-3 border rounded-md p-4" aria-label="Monthly renewal permission">
      <h3 className="font-semibold">Monthly renewal permission</h3>
      <p>
        {s.enabled
          ? "Automatic renewals are enabled for this subscription. Payments are verified before access is extended."
          : "Automatic charging is disabled. Authorizing here records your agreement and adds restricted wallet permissions; it does not charge you or extend paid access."}
      </p>
      <p>
        Creator receives {displayAtomic(split.creatorAtomic)} USDC · THESIS fee{" "}
        {displayAtomic(split.platformAtomic)} USDC.
        {s.feePolicy === "usdc-1pct-cap-0.10-v1"
          ? " 1% · max 0.10 USDC per successful period."
          : " Original authorised fee terms retained."}
      </p>
      {s.feePolicy === "legacy-10pct" && s.consentState && (
        <p role="status">
          New automatic charges under the previous fee policy are paused. Existing submitted
          payments can still be verified. Revoke the old permission and start a new subscription to
          authorise the capped fee; your recorded payment history is retained.
        </p>
      )}
      {s.enabled && s.nextDue && (
        <p>Next renewal boundary: {new Date(s.nextDue).toLocaleString()}.</p>
      )}
      {(s.lastPayment === "uncertain" || s.lastPayment === "submitted") && (
        <p role="status">Renewal payment is awaiting verification. Do not pay again.</p>
      )}
      {s.lastPayment === "reserved" && (
        <p role="status">
          Renewal is awaiting funds or network availability. Keep enough Solana USDC and SOL for
          fees in your wallet.
        </p>
      )}
      {s.lastPayment === "failed" && (
        <p role="status">The renewal transaction failed. Your paid access has not been extended.</p>
      )}
      {s.consentState === "authorized" ? (
        <p role="status">
          Permission verified for {displayAtomic(s.amountAtomic)} USDC per month, plus Solana
          network fees.
        </p>
      ) : (
        <>
          <p>
            Your purchased price is {displayAtomic(s.amountAtomic)} USDC per month, plus network
            fees. The saved fee terms apply to each successfully paid period. Future creator price
            changes do not alter this agreement.
          </p>
          <p>
            When automatic billing is enabled, THESIS can initiate renewals using this permission
            without asking you to sign each payment. Cancel at any time to end membership
            immediately, or revoke this permission to keep only your already-paid access.
          </p>
          <p>
            These provider restrictions pin USDC amounts and recipients per instruction. They do not
            independently enforce a monthly spending cap. Automatic charging remains disabled until
            the billing safeguards and rollout are complete.
          </p>
          <label className="flex gap-2 items-start">
            <input
              type="checkbox"
              checked={agreed}
              disabled={busy}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>
              I authorize monthly renewal at this price when billing launches and understand the
              wallet permissions and cancellation terms.
            </span>
          </label>
          <Button
            disabled={
              busy ||
              !agreed ||
              !active ||
              !s.available ||
              wallet?.status !== "ready" ||
              !wallet.authorizeRenewal
            }
            onClick={() => authorize.mutate()}
          >
            {authorize.isPending
              ? "Setting up permission…"
              : s.consentState === "ready"
                ? "Finish authorization"
                : "Authorize renewal permission"}
          </Button>
          {wallet?.status !== "ready" && (
            <p>Open Wallet to finish connecting before authorizing.</p>
          )}
          {s.consentState === "ready" && (
            <Button variant="outline" disabled={busy} onClick={() => verify.mutate()}>
              Verify existing wallet permission
            </Button>
          )}
          {(s.consentState === "reserved" || s.consentState === "policy_recorded") && (
            <p role="status">
              Setup is unfinished. Contact THESIS support if it does not complete; retrying will not
              create another signer.
            </p>
          )}
        </>
      )}
      {s.consentState && (
        <Button variant="outline" disabled={busy} onClick={() => stop.mutate()}>
          {stop.isPending ? "Revoking…" : "Revoke renewal permission"}
        </Button>
      )}
      {authorize.isError && <p role="alert">{authorize.error.message}</p>}
      {verify.isError && <p role="alert">{verify.error.message}</p>}
      {stop.isError && <p role="alert">{stop.error.message}</p>}
    </section>
  );
}
