import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Gift } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { useThesisWallet } from "./wallet/context";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { prepareThesisTip, prepareProfileTip, verifyThesisTip } from "@/lib/tips/functions";
import type { TipQuote } from "@/lib/tips/input";
import { displayAmount } from "@/lib/wallet/networks";
import type { WalletResult } from "@/lib/wallet/errors";
import type { Thesis } from "@/lib/theses";

async function value<T>(request: Promise<WalletResult<T>>) {
  const r = await request;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
type PendingTip = { id: string; signature: string | null };
export function ThesisTip({ thesis }: { thesis: Thesis }) {
  const { user } = useSession();
  if (thesis.local || thesis.demo || !thesis.uuid || !thesis.authorId) return null;
  return <TipAction key={`${user?.id}:${thesis.uuid}`} thesis={thesis} userId={user?.id ?? null} />;
}
export function ProfileTip({ profile }: { profile: { id: string; username: string } }) {
  const { user, ready } = useSession();
  if (!ready || user?.id === profile.id) return null;
  return (
    <TipAction
      key={`${user?.id}:profile:${profile.id}`}
      profile={profile}
      userId={user?.id ?? null}
    />
  );
}
function TipAction({
  thesis,
  profile,
  userId,
}: {
  thesis?: Thesis;
  profile?: { id: string; username: string };
  userId: string | null;
}) {
  const targetId = thesis?.uuid ?? `profile:${profile!.id}`;
  const creatorId = thesis?.authorId ?? profile!.id;
  const handle = thesis ? (thesis.profileHandle ?? thesis.handle) : profile!.username;
  const nextUrl = thesis ? `/thesis/${thesis.id}` : `/profile/${profile!.username}`;
  const wallet = useThesisWallet(),
    client = useQueryClient();
  const [open, setOpen] = useState(false),
    [amount, setAmount] = useState("1"),
    [quote, setQuote] = useState<TipQuote | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [pending, setPending] = useState<PendingTip | null>(null),
    [manualSignature, setManualSignature] = useState("");
  const lock = useRef(false),
    key = `thesis:tip:${userId}:${targetId}`;
  const receipt = useQuery({
    queryKey: ["tip-receipt", userId, pending?.id, pending?.signature],
    enabled: open && !!userId && !!pending?.signature && wallet.status === "ready",
    queryFn: () =>
      value(verifyThesisTip({ data: { id: pending!.id, signature: pending!.signature! } })),
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === "pending" ? 4000 : false),
  });
  useEffect(() => {
    if (receipt.data?.status !== "confirmed" && receipt.data?.status !== "failed") return;
    try {
      localStorage.removeItem(key);
    } catch {
      /* receipt remains visible */
    }
    void client.invalidateQueries({ queryKey: ["wallet-assets", userId] });
    void client.invalidateQueries({ queryKey: ["wallet-cash", userId] });
    void client.invalidateQueries({ queryKey: ["wallet-history", userId] });
    void client.invalidateQueries({ queryKey: ["tips-dashboard", userId] });
  }, [receipt.data?.status, key, client, userId]);
  function show() {
    setQuote(null);
    setError("");
    setPending(null);
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as PendingTip | null;
      if (saved && /^[0-9a-f-]{36}$/.test(saved.id)) setPending(saved);
    } catch {
      /* no saved tip */
    }
    setOpen(true);
  }
  async function review() {
    if (lock.current || !userId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      setQuote(
        await value(
          thesis
            ? prepareThesisTip({
                data: { id: crypto.randomUUID(), thesisId: thesis.uuid!, amount },
              })
            : prepareProfileTip({
                data: { id: crypto.randomUUID(), profileId: profile!.id, amount },
              }),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the tip.");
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
    const record: PendingTip = { id: quote.id, signature: null };
    try {
      // Persist the intent before signing. An uncertain send must not offer automatic repayment.
      localStorage.setItem(key, JSON.stringify(record));
      setPending(record);
      const signature = await wallet.send(quote.transfer);
      record.signature = signature;
      setPending({ ...record });
      try {
        localStorage.setItem(key, JSON.stringify(record));
      } catch {
        setError("Keep the transaction signature below until verification completes.");
      }
      setQuote(null);
    } catch {
      setQuote(null);
      setError(
        "The wallet could not complete this request. If it broadcast a transaction, retry verification using its signature. Check wallet history before starting another tip.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const final = receipt.data?.status === "confirmed" || receipt.data?.status === "failed";
  return (
    <>
      <Button variant="outline" size="sm" onClick={show}>
        <Gift size={16} /> Tip USDC
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>Tip @{handle}</DialogTitle>
          <DialogDescription>
            Send Solana USDC from your THESIS wallet. THESIS charges 1%, capped at 0.10 USDC per
            tip, deducted from publisher proceeds.
          </DialogDescription>
          {!userId ? (
            <Button asChild>
              <Link to="/auth" search={{ next: nextUrl }}>
                Sign in to tip
              </Link>
            </Button>
          ) : creatorId === userId ? (
            <p>You cannot tip yourself.</p>
          ) : wallet.status !== "ready" ? (
            <>
              <p>Open your wallet to finish connecting before tipping.</p>
              <Button asChild>
                <Link to="/wallet">Open wallet</Link>
              </Button>
            </>
          ) : pending ? (
            <>
              <p role="status">
                {busy
                  ? "Confirm the transaction in your wallet."
                  : receipt.data?.status === "confirmed"
                    ? "Tip confirmed. Both USDC transfers are finalized."
                    : receipt.data?.status === "failed"
                      ? "Transaction failed. No tip was transferred. Network fees may still apply."
                      : "Tip awaiting verification. Do not send it again."}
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
                        disabled={busy || receipt.isFetching}
                        onClick={() => {
                          const next = { ...pending, signature: null };
                          try {
                            localStorage.setItem(key, JSON.stringify(next));
                          } catch {
                            /* keep the local recovery view */
                          }
                          setManualSignature(pending.signature ?? "");
                          setPending(next);
                        }}
                      >
                        Check a different transaction signature
                      </Button>
                    </>
                  )}
                </>
              ) : !busy ? (
                <>
                  <label htmlFor={`signature-${targetId}`}>
                    Transaction signature, if the wallet broadcast it
                  </label>
                  <Input
                    id={`signature-${targetId}`}
                    value={manualSignature}
                    onChange={(e) => setManualSignature(e.target.value)}
                  />
                  <Button
                    disabled={!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(manualSignature)}
                    onClick={() => {
                      const next = { ...pending, signature: manualSignature };
                      try {
                        localStorage.setItem(key, JSON.stringify(next));
                      } catch {
                        /* verification can continue */
                      }
                      setPending(next);
                    }}
                  >
                    Verify transaction
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Only continue if you have checked that no transaction was sent. Sending another tip could otherwise charge you twice.",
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
                <dt>Total tip</dt>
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
                USDC is deducted from your Solana wallet. SOL fees and any token-account creation
                costs are additional.
              </p>
              <details className="text-xs">
                <summary>Receiving wallets</summary>
                <p className="break-all">Publisher: {quote.creatorAddress}</p>
                <p className="break-all">THESIS: {quote.treasuryAddress}</p>
              </details>
              <Button disabled={busy} onClick={send}>
                {busy ? "Waiting for wallet…" : "Confirm and send tip"}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setQuote(null)}>
                Change amount
              </Button>
            </>
          ) : (
            <>
              <label htmlFor={`tip-${targetId}`}>Tip amount (USDC)</label>
              <Input
                id={`tip-${targetId}`}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={busy}
              />
              <p className="text-xs">Minimum 0.10 USDC. Requires Solana USDC and SOL for fees.</p>
              <Button disabled={busy} onClick={review}>
                {busy ? "Checking balance and fees…" : "Review tip"}
              </Button>
            </>
          )}
          {(error || receipt.error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || receipt.error?.message}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
