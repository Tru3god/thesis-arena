import { useEffect, useState } from "react";
import { useResearchDeadline } from "@/hooks/use-research-deadline";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  readBountyFunding,
  prepareBountyDeposit,
  sendBountyDeposit,
  refreshBountyDeposit,
} from "@/lib/research-funding.functions";
import type { ResearchRequestDraft } from "@/lib/research-hub-db";
import { checkedFundingStatus } from "@/lib/research-funding-status";
import { displayAtomic } from "@/lib/research-price";
import { useThesisWallet } from "./wallet/context";
import { Button } from "./ui/button";
export function BountyFundingControls({
  draft,
  edit,
  remove,
}: {
  draft: ResearchRequestDraft;
  edit: () => void;
  remove: () => void;
}) {
  const [id, setId] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [ack, setAck] = useState(false),
    [error, setError] = useState(""),
    [now, setNow] = useState(Date.now);
  const wallet = useThesisWallet(),
    client = useQueryClient(),
    q = useQuery({
      queryKey: ["bounty-funding", draft.user_id, draft.id],
      queryFn: async () =>
        checkedFundingStatus(
          await readBountyFunding({ data: { id: draft.id } }),
          draft.user_id,
          draft.id,
        ),
      retry: 1,
      retryDelay: 250,
    });
  const d = q.data,
    p = d?.transaction,
    f = d?.funding,
    refetch = q.refetch;
  const deadlineReached = useResearchDeadline(f?.deadline ?? draft.deadline);
  const expired = p?.status === "prepared" && !!p.expires_at && Date.parse(p.expires_at) <= now;
  useEffect(() => setAck(false), [p?.id]);
  useEffect(() => {
    if (p?.status !== "prepared" || !p.unsigned_wire) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [p?.status, p?.unsigned_wire]);
  useEffect(() => {
    if (p?.status !== "submitted") return;
    const t = setInterval(() => {
      refreshBountyDeposit({ data: { id: p.id } })
        .then(() =>
          Promise.all([
            refetch(),
            client.invalidateQueries({ queryKey: ["funded-research-bounties"] }),
          ]),
        )
        .catch(() => {});
    }, 15000);
    return () => clearInterval(t);
  }, [p?.id, p?.status, refetch, client]);
  async function act(kind: "prepare" | "sign" | "check" | "retry") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (kind === "check") {
        const latest = await refetch();
        if (latest.error) throw latest.error;
        if (!latest.data?.enabled)
          throw new Error(
            "Devnet funding is paused. Refresh its status after the funding setting is enabled.",
          );
        if (latest.data.transaction)
          await refreshBountyDeposit({ data: { id: latest.data.transaction.id } });
      } else if (kind === "prepare") {
        await prepareBountyDeposit({ data: { id, requestId: draft.id, revision: draft.revision } });
        setId(crypto.randomUUID());
        setAck(false);
      } else if (p) {
        if (kind === "retry") await sendBountyDeposit({ data: { id: p.id } });
        else {
          if (!ack || !f || !p.unsigned_wire || !p.expires_at || !wallet.signBountyFunding)
            throw new Error("Review the funding terms and open the original host wallet.");
          const signedWire = await wallet.signBountyFunding({
            wire: p.unsigned_wire,
            address: f.host_address,
            expires: Date.parse(p.expires_at),
          });
          await sendBountyDeposit({ data: { id: p.id, signedWire } });
        }
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Funding could not complete. Check its status before retrying.",
      );
    } finally {
      setBusy(false);
      await refetch();
      await client.invalidateQueries({ queryKey: ["funded-research-bounties"] });
    }
  }
  if (q.isPending) return <p role="status">Loading funding status…</p>;
  if (q.isError)
    return (
      <div role="alert">
        <p>{q.error.message}</p>
        <Button variant="outline" onClick={() => void refetch()}>
          Retry funding status
        </Button>
      </div>
    );
  return (
    <section aria-label="Bounty funding">
      {!f && (
        <div className="research-hub-actions">
          <Button variant="outline" disabled={busy} onClick={edit}>
            Edit
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            aria-label={`Delete draft: ${draft.title}`}
            onClick={remove}
          >
            Delete
          </Button>
        </div>
      )}
      {f?.funded_at ? (
        <div role="status">
          <p>{deadlineReached ? "Expired · Submissions closed" : "Available in Browse"}</p>
          <p className="quiet-copy text-sm">Funded on devnet</p>
        </div>
      ) : (
        <>
          {f && <p>Funding terms locked · Solana devnet · Test funds only</p>}
          {p && !d?.enabled && (
            <p role="status">Devnet funding is paused. Refresh funding status after enabling it.</p>
          )}
          {p && (p.status === "prepared" || p.status === "submitted") ? (
            <>
              <p>
                {p.status === "submitted"
                  ? "Awaiting finalized funding. Do not make another deposit."
                  : "Review devnet funding"}
              </p>
              {f && (
                <>
                  <details>
                    <summary>Locked research brief</summary>
                    <h4>{draft.title}</h4>
                    <p className="research-bounty-copy">{draft.brief}</p>
                    <h4>Deliverables</h4>
                    <p className="research-bounty-copy">{draft.deliverables}</p>
                    <h4>Judging criteria</h4>
                    <p className="research-bounty-copy">{draft.judging_criteria}</p>
                    <p>
                      {draft.result_visibility === "private"
                        ? "Private submissions"
                        : "Public confirmed submissions"}
                    </p>
                  </details>
                  <p>
                    Budget:{" "}
                    {displayAtomic(
                      String(f.gross_slots.reduce<bigint>((n, g) => n + BigInt(g), 0n)),
                    )}{" "}
                    test USDC
                  </p>
                  <p>Deadline: {new Date(f.deadline).toLocaleString()}</p>
                  <p>
                    Review ends: {new Date(f.review_until).toLocaleString()} · Settlement opens:{" "}
                    {new Date(f.settle_after).toLocaleString()}
                  </p>
                  <ol>
                    {f.gross_slots.map((g, i) => (
                      <li key={i}>
                        Slot {i + 1}: {displayAtomic(String(g))} gross ·{" "}
                        {displayAtomic(String(BigInt(g) - (BigInt(g) * 200n) / 10000n))} to
                        researcher
                      </li>
                    ))}
                  </ol>
                  <p>
                    Legacy devnet: 2% on paid awards only. Unused slots are fully refundable after
                    the original review and appeal windows.
                  </p>
                </>
              )}
              {p.status === "prepared" && p.unsigned_wire && (
                <>
                  <p>
                    Network fee:{" "}
                    {(Number(p.fee_lamports) / 1e9).toLocaleString(undefined, {
                      maximumFractionDigits: 9,
                    })}{" "}
                    test SOL · Account rent:{" "}
                    {(Number(p.rent_lamports) / 1e9).toLocaleString(undefined, {
                      maximumFractionDigits: 9,
                    })}{" "}
                    test SOL
                  </p>
                  <label className="research-submission-ack">
                    <input
                      type="checkbox"
                      checked={ack}
                      disabled={busy}
                      onChange={(e) => setAck(e.target.checked)}
                    />
                    I reviewed the locked brief, rewards and deadlines. This deposits test USDC into
                    devnet escrow.
                  </label>
                  {expired && (
                    <p role="status">
                      Prepared transaction expired. Check funding status before preparing it again.
                    </p>
                  )}
                  <Button
                    disabled={
                      busy ||
                      !ack ||
                      expired ||
                      !d?.enabled ||
                      wallet.status !== "ready" ||
                      !wallet.signBountyFunding
                    }
                    onClick={() => void act("sign")}
                  >
                    Sign and fund test bounty
                  </Button>
                  {wallet.status !== "ready" && <Link to="/wallet">Open wallet</Link>}
                </>
              )}
              <div className="research-hub-actions">
                <Button variant="outline" disabled={busy} onClick={() => void act("check")}>
                  {busy ? "Checking…" : "Check funding status"}
                </Button>
                {p.status === "submitted" && (
                  <Button
                    variant="outline"
                    disabled={busy || !d?.enabled}
                    onClick={() => void act("retry")}
                  >
                    Retry same funding transaction
                  </Button>
                )}
              </div>
            </>
          ) : d?.enabled ? (
            <>
              <p>Reviewing funding locks this brief and its reward terms.</p>
              <Button variant="outline" disabled={busy} onClick={() => void act("prepare")}>
                {busy ? "Preparing…" : "Review devnet funding"}
              </Button>
            </>
          ) : (
            <div>
              <p>Devnet funding is not enabled yet.</p>
              <Button variant="outline" disabled={q.isFetching} onClick={() => void refetch()}>
                Refresh funding status
              </Button>
            </div>
          )}
        </>
      )}
      {(p?.signature || f?.funding_signature) && (
        <a
          href={`https://explorer.solana.com/tx/${p?.signature ?? f?.funding_signature}?cluster=devnet`}
          target="_blank"
          rel="noopener noreferrer"
        >
          View devnet funding transaction
        </a>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
