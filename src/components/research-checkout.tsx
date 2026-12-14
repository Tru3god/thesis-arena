import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { useThesisWallet } from "./wallet/context";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import {
  prepareResearchCheckout,
  checkResearchCheckout,
  readResearchCheckout,
} from "@/lib/checkout/functions";
import type { CheckoutInput, CheckoutQuote } from "@/lib/checkout/input";
import type { WalletResult } from "@/lib/wallet/errors";
import { displayAmount } from "@/lib/wallet/networks";
async function value<T>(request: Promise<WalletResult<T>>) {
  const r = await request;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
type Pending = { id: string; signature: string | null };
export function ResearchCheckoutAction({
  kind,
  targetId,
  creatorId,
  label,
  resumeId,
}: Omit<CheckoutInput, "id"> & {
  creatorId: string;
  label: string;
  resumeId?: string | undefined;
}) {
  const { user, ready } = useSession();
  if (!ready || user?.id === creatorId) return null;
  return (
    <CheckoutDialog
      key={`${kind}:${targetId}:${user?.id ?? "visitor"}`}
      kind={kind}
      targetId={targetId}
      label={label}
      userId={user?.id ?? null}
      resumeId={resumeId}
    />
  );
}
function CheckoutDialog({
  kind,
  targetId,
  label,
  userId,
  resumeId,
}: Omit<CheckoutInput, "id"> & {
  label: string;
  userId: string | null;
  resumeId: string | undefined;
}) {
  const wallet = useThesisWallet(),
    client = useQueryClient();
  const [open, setOpen] = useState(false),
    [quote, setQuote] = useState<CheckoutQuote | null>(null),
    [pending, setPending] = useState<Pending | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [manual, setManual] = useState("");
  const lock = useRef(false),
    key = `thesis:checkout:${userId}:${kind}:${targetId}`;
  const receipt = useQuery({
    queryKey: ["research-checkout", userId, pending?.id, pending?.signature],
    enabled: open && !!userId && !!pending?.signature && wallet.status === "ready",
    queryFn: () =>
      value(checkResearchCheckout({ data: { id: pending!.id, signature: pending!.signature! } })),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.status === "pending" ? 4000 : false),
  });
  useEffect(() => {
    if (receipt.data?.status !== "confirmed" && receipt.data?.status !== "failed") return;
    try {
      localStorage.removeItem(key);
    } catch {
      /* keep receipt visible */
    }
    for (const name of [
      "protected-thesis",
      "protected-thesis-anchor",
      "my-membership",
      "subscription-overview",
      "inner-thesians",
      "wallet-assets",
      "wallet-cash",
      "wallet-history",
    ]) {
      void client.invalidateQueries({ queryKey: [name] });
    }
  }, [receipt.data?.status, key, client]);
  function show() {
    setQuote(null);
    setError("");
    setPending(resumeId ? { id: resumeId, signature: null } : null);
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Pending | null;
      if (
        saved &&
        /^[0-9a-f-]{36}$/.test(saved.id) &&
        (saved.signature === null || /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(saved.signature))
      )
        setPending(saved);
    } catch {
      /* no saved checkout */
    }
    setOpen(true);
  }
  async function review() {
    if (lock.current || !userId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const q = await value(
        prepareResearchCheckout({ data: { id: crypto.randomUUID(), kind, targetId } }),
      );
      setQuote(q);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare checkout.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function send() {
    if (lock.current || !quote || !userId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const record: Pending = { id: quote.id, signature: null };
    try {
      // Save before signing; a failed/uncertain send never automatically repeats payment.
      localStorage.setItem(key, JSON.stringify(record));
      setPending(record);
      const signature = await wallet.send(quote.transfer);
      record.signature = signature;
      setPending({ ...record });
      try {
        localStorage.setItem(key, JSON.stringify(record));
      } catch {
        setError("Keep the transaction signature until verification completes.");
      }
    } catch {
      setError(
        "The wallet could not complete checkout. Check wallet history and verify any transaction that was broadcast. Do not send another payment until you know the outcome.",
      );
    } finally {
      setQuote(null);
      lock.current = false;
      setBusy(false);
    }
  }
  async function recover() {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      const result = await value(readResearchCheckout({ data: { id: pending.id } }));
      if (result.signature) {
        const next = { ...pending, signature: result.signature };
        setPending(next);
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* still visible */
        }
      } else {
        setError(
          "No finalized receipt has been recorded. Check wallet history for the transaction signature; this does not prove that no transfer was sent.",
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not recover checkout.");
    } finally {
      setBusy(false);
    }
  }
  const final = receipt.data?.status === "confirmed" || receipt.data?.status === "failed";
  return (
    <>
      <Button variant="outline" onClick={show}>
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>
            {kind === "premium" ? "Unlock thesis" : "Subscribe for one month"}
          </DialogTitle>
          <DialogDescription>
            Pay native Solana USDC from your THESIS wallet. THESIS charges 1%, capped at 0.10 USDC
            per purchase, deducted from creator proceeds.
          </DialogDescription>
          <p>
            {kind === "premium"
              ? "Lifetime access to this published version. Later editions are separate unless the creator grants an upgrade."
              : "One month of Inner Thesians access starts when payment is verified. Automatic renewals are not enabled; this payment does not authorize future deductions. Cancellation immediately removes membership and access. There is no automatic refund."}
          </p>
          {!userId ? (
            <Button asChild>
              <Link
                to="/auth"
                search={{ next: typeof window === "undefined" ? "/" : window.location.pathname }}
              >
                Sign in to continue
              </Link>
            </Button>
          ) : wallet.status !== "ready" ? (
            <>
              <p>Open your wallet to finish connecting.</p>
              <Button asChild>
                <Link to="/wallet">Open wallet</Link>
              </Button>
            </>
          ) : pending ? (
            <>
              <p role="status">
                {busy
                  ? "Waiting for your wallet…"
                  : receipt.data?.status === "confirmed"
                    ? receipt.data.accessGranted
                      ? "Payment confirmed. Refreshing your research access…"
                      : "Payment confirmed and recorded. This membership is cancelled or expired, so it does not grant access."
                    : receipt.data?.status === "failed"
                      ? "Transaction failed. No research payment was transferred. Network fees may apply."
                      : "Payment awaiting verification. Do not send it again."}
              </p>
              {pending.signature ? (
                <>
                  <a
                    className="inline-link break-all"
                    href={`https://solscan.io/tx/${pending.signature}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View transaction
                  </a>
                  <p className="break-all text-xs">{pending.signature}</p>
                  {!final && (
                    <>
                      <Button disabled={receipt.isFetching} onClick={() => void receipt.refetch()}>
                        Retry verification
                      </Button>
                      <Button
                        variant="outline"
                        disabled={receipt.isFetching}
                        onClick={() => {
                          setManual(pending.signature ?? "");
                          setPending({ ...pending, signature: null });
                        }}
                      >
                        Check a different signature
                      </Button>
                    </>
                  )}
                </>
              ) : !busy ? (
                <>
                  <label htmlFor="checkout-signature">
                    Transaction signature from wallet history
                  </label>
                  <Input
                    id="checkout-signature"
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                  />
                  <Button
                    disabled={!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(manual)}
                    onClick={() => {
                      const next = { ...pending, signature: manual };
                      setPending(next);
                      try {
                        localStorage.setItem(key, JSON.stringify(next));
                      } catch {
                        /* retain displayed signature */
                      }
                    }}
                  >
                    Verify transaction
                  </Button>
                  <Button variant="outline" onClick={() => void recover()}>
                    Check recorded receipt
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Confirm you checked wallet history and no transaction was sent. Starting another payment could otherwise charge you twice. For a pending subscription, cancel it from the profile before starting again.",
                        )
                      ) {
                        try {
                          localStorage.removeItem(key);
                        } catch {
                          /* clear local view */
                        }
                        setPending(null);
                        setError("");
                      }
                    }}
                  >
                    I checked: no transaction was sent
                  </Button>
                </>
              ) : null}
            </>
          ) : quote ? (
            <>
              <p className="text-xs">
                {quote.feePolicy === "usdc-1pct-cap-0.10-v1"
                  ? "1% THESIS fee · max 0.10 USDC, included in the total."
                  : "Original quoted fee terms; exact amounts shown below."}
              </p>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <dt>Total</dt>
                <dd>{displayAmount(quote.gross, 6)} USDC</dd>
                <dt>@{quote.creatorHandle} receives</dt>
                <dd>{displayAmount(quote.creator, 6)} USDC</dd>
                <dt>THESIS fee</dt>
                <dd>{displayAmount(quote.platform, 6)} USDC</dd>
                <dt>Network fee</dt>
                <dd>{displayAmount(quote.transfer.fee, 9)} SOL</dd>
                <dt>Token-account creation</dt>
                <dd>{displayAmount(quote.transfer.rent, 9)} SOL</dd>
              </dl>
              <p className="text-xs">
                SOL fees and any token-account creation costs are additional. Review both receiving
                wallets before confirming.
              </p>
              <details className="text-xs">
                <summary>Receiving wallets</summary>
                <p className="break-all">Creator: {quote.creatorAddress}</p>
                <p className="break-all">THESIS: {quote.treasuryAddress}</p>
              </details>
              <Button disabled={busy} onClick={() => void send()}>
                Confirm and pay {displayAmount(quote.gross, 6)} USDC
              </Button>
            </>
          ) : (
            <Button disabled={busy} onClick={() => void review()}>
              {busy ? "Checking price, balance and fees…" : "Review payment"}
            </Button>
          )}
          {(error || receipt.error) && (
            <p role="alert" className="text-destructive">
              {error || receipt.error?.message}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
