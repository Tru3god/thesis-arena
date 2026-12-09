import { ProofDisclosure } from "./proof-disclosure";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { z } from "zod";
import { Button } from "./ui/button";
import { useSession } from "@/hooks/use-session";
import { useThesisWallet } from "./wallet/context";
import {
  thesisAnchorQuery,
  prepareThesisAnchor,
  confirmThesisAnchor,
  verifyThesisAnchor,
  protectedThesisAnchorQuery,
  verifyProtectedThesisAnchor,
} from "@/lib/thesis-anchor.functions";
import {
  anchorMemo,
  anchorExplorer,
  anchorStorageKey,
  validateAnchorSnapshot,
  type AnchorRecord,
  type AnchorQuote,
} from "@/lib/thesis-anchor";
import { formatTimestamp } from "@/lib/theses";
const localSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  signature: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
    .optional(),
  uncertain: z.boolean(),
});
type ThesisAnchorProps = {
  thesisId: string;
  authorId: string | null | undefined;
  protectedContent?: boolean;
};
export function ThesisAnchor(props: ThesisAnchorProps) {
  const { user } = useSession();
  return <ThesisAnchorPanel key={`${props.thesisId}:${user?.id ?? "anon"}`} {...props} />;
}
function ThesisAnchorPanel({ thesisId, authorId, protectedContent = false }: ThesisAnchorProps) {
  const { user } = useSession(),
    wallet = useThesisWallet();
  const own = user?.id === authorId && !!user;
  const query = useQuery(thesisAnchorQuery(thesisId));
  const privateQuery = useQuery({
    ...protectedThesisAnchorQuery(thesisId, user?.id),
    enabled: protectedContent && !!user,
  });
  const visibleRecord = protectedContent
    ? user && !privateQuery.isError
      ? privateQuery.data?.record
      : null
    : query.data?.record;
  const commitment = query.data?.commitment;
  const [prepared, setPrepared] = useState<AnchorRecord | null>(null),
    [quote, setQuote] = useState<AnchorQuote | null>(null);
  const [saved, setSaved] = useState<z.infer<typeof localSchema> | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [consent, setConsent] = useState(false),
    [recovery, setRecovery] = useState("");
  const lock = useRef(false);
  const legacyKey = anchorStorageKey(user?.id ?? "anon", thesisId, "devnet");
  let hasLegacyAttempt = false;
  try {
    hasLegacyAttempt = typeof localStorage !== "undefined" && !!localStorage.getItem(legacyKey);
  } catch {
    /* Optional storage. */
  }
  const cluster =
    visibleRecord?.cluster ??
    commitment?.cluster ??
    prepared?.cluster ??
    (hasLegacyAttempt ? "devnet" : "mainnet");
  const key = anchorStorageKey(user?.id ?? "anon", thesisId, cluster);
  useEffect(() => {
    setPrepared(null);
    setQuote(null);
    setConsent(false);
    setSaved(null);
    setError("");
    setNotice("");
  }, [user?.id, thesisId]);
  useEffect(() => {
    setSaved(null);
    try {
      const r = localSchema.safeParse(JSON.parse(localStorage.getItem(key) || "null"));
      if (r.success) setSaved(r.data);
    } catch {
      /* Storage is optional. */
    }
  }, [key]);
  function persist(r: z.infer<typeof localSchema>) {
    setSaved(r);
    try {
      localStorage.setItem(key, JSON.stringify(r));
    } catch {
      /* Keep visible signature. */
    }
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Proof request could not complete.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const record = prepared?.signature ? prepared : (visibleRecord ?? prepared);
  if (query.isPending)
    return (
      <section className="resolution-panel" aria-busy="true">
        Loading Proof of Thesis…
      </section>
    );
  if (query.isError)
    return (
      <section className="resolution-panel">
        <p>Could not load Proof of Thesis.</p>
        <Button onClick={() => void query.refetch()}>Retry proof</Button>
      </section>
    );
  if (!query.data?.available) return null;
  if (protectedContent && !record && !own)
    return (
      <ProofDisclosure cluster={cluster} anchored={!!commitment?.signature}>
        <h2>PROOF OF THESIS · SOLANA {cluster.toUpperCase()}</h2>
        <p>
          The fingerprint and receipt are public. The full original snapshot requires access to this
          research.
        </p>
        {commitment ? (
          <>
            <p className="break-all">
              SHA-256: <code>{commitment.content_hash}</code>
            </p>
            <p>
              {commitment.signature
                ? `Anchored on ${cluster}`
                : "Fingerprint preserved · Anchor pending"}
            </p>
            {commitment.signature && (
              <>
                <p>
                  Anchored {formatTimestamp(commitment.block_time!)} · Finalized slot{" "}
                  {commitment.finalized_slot}.
                </p>
                <a
                  href={anchorExplorer("tx", commitment.signature, cluster)}
                  target="_blank"
                  rel="noreferrer"
                >
                  View finalized {cluster} transaction
                </a>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await verifyThesisAnchor({ data: { thesisId } });
                      if (!result.ok) throw new Error(result.error);
                      setNotice(
                        result.value.status === "verified"
                          ? "Verified: the on-chain memo and signing wallet match the public fingerprint. Full snapshot verification requires research access."
                          : "The saved commitment is not currently verifiable. No replacement was made.",
                      );
                    })
                  }
                >
                  Verify on-chain commitment
                </Button>
              </>
            )}
          </>
        ) : (
          <p>No public proof receipt is available yet.</p>
        )}
        {user && privateQuery.isPending && <p>Checking your access to the protected snapshot…</p>}
        {user && privateQuery.isError && (
          <Button onClick={() => void privateQuery.refetch()}>Retry protected proof access</Button>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </ProofDisclosure>
    );
  const finalized = !!record?.signature;
  const signature = record?.signature ?? saved?.signature;
  const uncertain = !!saved?.uncertain && !signature;
  async function confirm(sig: string) {
    let proof = record;
    if (!proof) {
      const r = await prepareThesisAnchor({ data: { thesisId, receiptOnly: true } });
      if (!r.ok) throw new Error(r.error);
      proof = r.value.record;
      setPrepared(proof);
    }
    persist({ hash: proof.content_hash, signature: sig, uncertain: false });
    const r = await confirmThesisAnchor({ data: { thesisId, signature: sig } });
    if (!r.ok) throw new Error(r.error);
    if (r.value.status !== "verified") {
      setNotice(
        r.value.status === "failed"
          ? `This ${cluster} transaction failed. Inspect its receipt before preparing again.`
          : `Waiting for ${cluster} finalization. Check the same transaction again shortly.`,
      );
      return;
    }
    setPrepared(r.value.record);
    setQuote(null);
    await query.refetch();
    setNotice(`Proof recorded on ${cluster}. Readers can now verify the original fingerprint.`);
  }
  function download() {
    if (!record) return;
    const url = URL.createObjectURL(
      new Blob([record.snapshot_text], { type: "application/json;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `thesis-proof-v1-${thesisId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <ProofDisclosure cluster={cluster} anchored={finalized}>
      <h2>PROOF OF THESIS · SOLANA {cluster.toUpperCase()}</h2>
      <p>
        {record
          ? "The original prediction has a preserved fingerprint."
          : "Prepare a fingerprint of the original prediction."}{" "}
        Anchoring proves a commitment to these contents at transaction time; it does not verify the
        prediction's outcome.
        {cluster === "devnet"
          ? " Devnet is a test network and its history can be reset."
          : " Mainnet fees use real SOL."}
      </p>
      {record && (
        <>
          {!record.original_matches && (
            <p role="alert">
              The current publication differs from this preserved original proof. Inspect the
              snapshot before relying on the current text.
            </p>
          )}
          <p className="break-all">
            SHA-256: <code>{record.content_hash}</code>
          </p>
          <p className="break-all">
            Signing wallet: <code>{record.signer ?? "Not selected yet"}</code>
          </p>
          <p>Snapshot prepared {formatTimestamp(record.prepared_at)}.</p>
          <details>
            <summary className="cursor-pointer">Original snapshot and exact memo</summary>
            <p className="break-all my-3">
              <code>{anchorMemo(record)}</code>
            </p>
            <pre className="whitespace-pre-wrap break-all text-sm max-h-80 overflow-auto">
              {record.snapshot_text}
            </pre>
            <Button variant="outline" onClick={download}>
              Download original snapshot
            </Button>
            <p className="quiet-copy mt-2">
              The fingerprint uses the exact UTF-8 bytes of this snapshot, with no added newline.
              Image paths and evidence URLs are included; external file contents are not hashed.
            </p>
          </details>
        </>
      )}
      {record && !finalized && <p role="status">Fingerprint preserved · Anchor pending</p>}
      {finalized && record && (
        <>
          <p>
            Anchored on {cluster} {formatTimestamp(record.block_time!)} · Finalized slot{" "}
            {record.finalized_slot}.
          </p>
          <a
            className="underline break-all block"
            href={anchorExplorer("tx", record.signature!, cluster)}
            target="_blank"
            rel="noreferrer"
          >
            View finalized {cluster} transaction
          </a>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await validateAnchorSnapshot(record);
                const r = await (
                  protectedContent ? verifyProtectedThesisAnchor : verifyThesisAnchor
                )({ data: { thesisId } });
                if (!r.ok) throw new Error(r.error);
                setNotice(
                  r.value.status === "verified"
                    ? `Verified now: original snapshot hash, author wallet and exact memo match the finalized ${cluster} transaction.`
                    : `The ${cluster} receipt is not currently verifiable. The saved receipt remains visible; no replacement was made.`,
                );
              })
            }
          >
            Verify original thesis
          </Button>
        </>
      )}
      {!finalized && !own && (
        <p className="quiet-copy">
          Anchor pending. The author has not recorded a finalized {cluster} proof for this thesis.
        </p>
      )}
      {!finalized && own && (
        <>
          {wallet.status !== "ready" ? (
            <p>
              <Link to="/wallet" className="underline">
                Open your THESIS wallet
              </Link>{" "}
              before preparing a proof.
            </p>
          ) : (
            <>
              <p>
                Your original snapshot stays preserved. Signing uses{" "}
                {cluster === "devnet" ? "devnet test SOL" : "real mainnet SOL"} for the network fee.
                Review the snapshot and approve the wallet transaction yourself.
              </p>
              {!signature && !uncertain && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const r = await prepareThesisAnchor({ data: { thesisId } });
                      if (!r.ok) throw new Error(r.error);
                      await validateAnchorSnapshot(r.value.record);
                      setPrepared(r.value.record);
                      setQuote(r.value.quote);
                      setConsent(false);
                      if (r.value.record.signature) await query.refetch();
                    })
                  }
                >
                  Prepare {cluster} proof
                </Button>
              )}
              {quote && !signature && !uncertain && (
                <>
                  <p>
                    Estimated fee: {quote.feeLamports / 1e9}{" "}
                    {cluster === "devnet" ? "devnet SOL" : "SOL (real mainnet fee)"}.
                  </p>
                  <label className="flex gap-2">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    I reviewed the original snapshot and approve its {cluster} memo and fee.
                  </label>
                  <Button
                    disabled={
                      busy ||
                      !consent ||
                      !wallet.sendThesisAnchor ||
                      quote.address !== wallet.addresses.solana
                    }
                    onClick={() =>
                      void run(async () => {
                        if (quote.expires <= Date.now())
                          throw new Error(
                            "Preparation expired. Prepare the same original proof again.",
                          );
                        if (!record) throw new Error("Original snapshot unavailable.");
                        await validateAnchorSnapshot(record);
                        persist({ hash: quote.hash, uncertain: true });
                        setConsent(false);
                        let sig: string;
                        try {
                          sig = await wallet.sendThesisAnchor!(quote);
                        } catch {
                          throw new Error(
                            "Signing or submission did not complete. Inspect wallet activity before signing again; a transaction may still have been sent.",
                          );
                        }
                        persist({ hash: quote.hash, signature: sig, uncertain: false });
                        await confirm(sig);
                      })
                    }
                  >
                    Approve and anchor on {cluster}
                  </Button>
                </>
              )}
              {signature && (
                <>
                  <a
                    className="underline break-all block"
                    href={anchorExplorer("tx", signature, cluster)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View submitted {cluster} transaction
                  </a>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await confirm(signature);
                      })
                    }
                  >
                    Check existing transaction
                  </Button>
                </>
              )}
              {!record && saved && (
                <p className="break-all">
                  Expected memo:{" "}
                  <code>{anchorMemo({ thesis_id: thesisId, content_hash: saved.hash })}</code>
                </p>
              )}
              <details>
                <summary className="cursor-pointer">Recover a submitted proof</summary>
                <p>
                  Use the transaction signature from your {cluster} explorer activity. Recovery
                  verifies the existing receipt and never resends it.
                </p>
                <label className="block">
                  {cluster} transaction signature
                  <input
                    className="w-full rounded border bg-background p-2"
                    value={recovery}
                    onChange={(e) => setRecovery(e.target.value)}
                    maxLength={88}
                  />
                </label>
                <Button
                  disabled={busy || !recovery}
                  onClick={() =>
                    void run(async () => {
                      const sig = z
                        .string()
                        .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
                        .parse(recovery);
                      await confirm(sig);
                    })
                  }
                >
                  Recover {cluster} receipt
                </Button>
                {uncertain && (
                  <>
                    <p>
                      Submission is uncertain. Inspect your wallet for the exact memo above before
                      preparing another transaction.
                    </p>
                    <a
                      className="underline block"
                      href={anchorExplorer("address", wallet.addresses.solana!, cluster)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Inspect wallet activity on {cluster}
                    </a>
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() => {
                        setSaved(null);
                        setQuote(null);
                        try {
                          localStorage.removeItem(key);
                        } catch {
                          /* Local storage is optional. */
                        }
                      }}
                    >
                      I checked activity — prepare again
                    </Button>
                  </>
                )}
              </details>
            </>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </ProofDisclosure>
  );
}
