import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  readHostBountyReview,
  prepareBountyAward,
  sendBountyAward,
  refreshBountyAward,
} from "@/lib/research-awards.functions";
import { displayAtomic } from "@/lib/research-price";
import { useThesisWallet } from "./wallet/context";
import { Button } from "./ui/button";
export function HostBountyReview({ requestId, userId }: { requestId: string; userId: string }) {
  const [page, setPage] = useState(0),
    [slot, setSlot] = useState(0),
    [selected, setSelected] = useState(""),
    [id, setId] = useState(() => crypto.randomUUID()),
    [ack, setAck] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const wallet = useThesisWallet(),
    q = useQuery({
      queryKey: ["host-bounty-review", userId, requestId, page],
      queryFn: () => readHostBountyReview({ data: { id: requestId, page } }),
    });
  const pending = q.data?.history.find((p) => p.status === "prepared" || p.status === "submitted");
  const refetch = q.refetch;
  useEffect(() => setAck(false), [pending?.id]);
  useEffect(() => {
    if (pending?.status !== "submitted") return;
    const timer = setInterval(() => {
      refreshBountyAward({ data: { id: pending.id } })
        .then(() => refetch())
        .catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [pending?.id, pending?.status, refetch]);
  const currentSlot = q.data?.state?.slots[slot];
  const activeSlot =
    currentSlot && currentSlot.state < 2
      ? slot
      : (q.data?.state?.slots.findIndex((s) => s.state < 2) ?? -1);
  async function act(kind: "prepare" | "sign" | "check" | "retry") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (kind === "prepare") {
        await prepareBountyAward({
          data: { id, requestId, submissionId: selected, slot: activeSlot },
        });
        setId(crypto.randomUUID());
        setAck(false);
      } else if (pending) {
        if (kind === "check") await refreshBountyAward({ data: { id: pending.id } });
        else if (kind === "retry") await sendBountyAward({ data: { id: pending.id } });
        else {
          if (
            !ack ||
            !wallet.signBountyAward ||
            !pending.unsigned_wire ||
            !pending.expires_at ||
            !q.data
          )
            throw new Error("Review the proposal and open the original host wallet.");
          const signedWire = await wallet.signBountyAward({
            wire: pending.unsigned_wire,
            address: q.data.funding.host_address,
            expires: Date.parse(pending.expires_at),
          });
          await sendBountyAward({ data: { id: pending.id, signedWire } });
        }
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not complete this proposal. Check its status.",
      );
    } finally {
      setBusy(false);
      await q.refetch();
    }
  }
  if (q.isPending) return <p role="status">Loading host review…</p>;
  if (q.isError)
    return (
      <div role="alert">
        <p>{q.error.message}</p>
        <Button variant="outline" onClick={() => void q.refetch()}>
          Retry host review
        </Button>
      </div>
    );
  const d = q.data,
    candidate = d.submissions.find((s) => s.id === selected);
  return (
    <section className="research-request-form">
      <h3>Host review</h3>
      <p>
        Review ends {new Date(d.funding.review_until).toLocaleString()}. Proposals do not pay
        rewards.
      </p>
      <h4>{d.fresh ? "Verified reward slots" : "Last recorded reward slots"}</h4>
      <ol>
        {d.state?.slots.map((s, i) => (
          <li key={i}>
            Slot {i + 1}:{" "}
            {displayAtomic(String(BigInt(s.gross) - (BigInt(s.gross) * 200n) / 10000n))} test USDC
            after fee ·{" "}
            {s.state === 0
              ? "Unassigned"
              : s.state === 1
                ? `Proposed: ${s.researcher}`
                : s.state === 2
                  ? "Paid"
                  : "Refunded"}
          </li>
        ))}
      </ol>
      <h4>Confirmed submissions</h4>
      {d.submissions.length ? (
        <>
          <label>
            Research version
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setAck(false);
              }}
            >
              <option value="">Choose research</option>
              {d.submissions.map((s) => (
                <option
                  key={s.id}
                  value={s.id}
                  disabled={d.state?.slots.some(
                    (r, i) =>
                      i !== activeSlot &&
                      (r.state === 1 || r.state === 2) &&
                      r.researcher === s.researcher_address,
                  )}
                >
                  {s.title} · {s.researcher_address.slice(0, 8)} ·{" "}
                  {new Date(s.created_at).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          {candidate && !pending && (
            <article className="research-request-card">
              <h4>{candidate.title}</h4>
              <p className="research-bounty-copy">{candidate.content}</p>
              {candidate.evidence_url && (
                <a href={candidate.evidence_url} target="_blank" rel="noopener noreferrer">
                  View supporting source
                </a>
              )}
            </article>
          )}
        </>
      ) : (
        <p>No confirmed research to review yet.</p>
      )}
      <div className="research-hub-actions">
        <Button
          variant="outline"
          disabled={!page || busy}
          onClick={() => {
            setPage((p) => p - 1);
            setSelected("");
          }}
        >
          Previous research
        </Button>
        <span>Page {page + 1}</span>
        <Button
          variant="outline"
          disabled={!d.hasMore || busy}
          onClick={() => {
            setPage((p) => p + 1);
            setSelected("");
          }}
        >
          Next research
        </Button>
      </div>
      {pending ? (
        <article className="research-request-card">
          <h4>Proposal · Slot {pending.slot_index + 1}</h4>
          <p>Researcher: {pending.researcher_address}</p>
          {d.pendingResearch && (
            <>
              <h4>{d.pendingResearch.title}</h4>
              <p className="research-bounty-copy">{d.pendingResearch.content}</p>
            </>
          )}
          {d.state?.slots[pending.slot_index]?.state === 1 && (
            <p>This replaces the current proposal for this slot. No reward is paid now.</p>
          )}
          <p>Research hash: {pending.content_hash}</p>
          <p>
            {pending.status} ·{" "}
            {displayAtomic(
              String(BigInt(pending.gross_atomic) - (BigInt(pending.gross_atomic) * 200n) / 10000n),
            )}{" "}
            test USDC after fee
          </p>
          {pending.status === "prepared" && pending.unsigned_wire && (
            <>
              <p>
                Estimated network fee:{" "}
                {(Number(pending.fee_lamports) / 1e9).toLocaleString(undefined, {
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
                I reviewed this research and want to propose this researcher for this reward slot.
              </label>
              <Button
                disabled={
                  busy ||
                  !ack ||
                  wallet.status !== "ready" ||
                  !wallet.signBountyAward ||
                  !d.canPropose
                }
                onClick={() => void act("sign")}
              >
                Sign award proposal
              </Button>
            </>
          )}
          <div className="research-hub-actions">
            <Button variant="outline" disabled={busy} onClick={() => void act("check")}>
              Check proposal status
            </Button>
            {pending.status === "submitted" && (
              <Button variant="outline" disabled={busy} onClick={() => void act("retry")}>
                Retry same proposal
              </Button>
            )}
          </div>
        </article>
      ) : !d.enabled ? (
        <p>Devnet award signing is not enabled yet.</p>
      ) : !d.canPropose ? (
        <p>
          Winner proposals are unavailable outside the review window or while a dispute is active.
        </p>
      ) : (
        <>
          <label>
            Reward slot
            <select value={activeSlot} onChange={(e) => setSlot(Number(e.target.value))}>
              {d.state?.slots.map(
                (s, i) =>
                  s.state < 2 && (
                    <option value={i} key={i}>
                      Slot {i + 1}
                      {s.state === 1 ? " · Replace current proposal" : ""}
                    </option>
                  ),
              )}
            </select>
          </label>
          <Button
            disabled={
              busy ||
              !selected ||
              activeSlot < 0 ||
              !d.state?.slots[activeSlot] ||
              d.state.slots[activeSlot]!.state > 1
            }
            onClick={() => void act("prepare")}
          >
            {busy ? "Preparing…" : "Review award proposal"}
          </Button>
          <p>
            One researcher per slot. Changing a proposed winner requires a new signed proposal
            during review.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {d.history.some((p) => p.status === "confirmed") && (
        <>
          <h4>Confirmed proposal history</h4>
          <ul>
            {d.history
              .filter((p) => p.status === "confirmed")
              .map((p) => (
                <li key={p.id}>
                  Slot {p.slot_index + 1} · {p.researcher_address.slice(0, 8)} ·{" "}
                  <a
                    href={`https://explorer.solana.com/tx/${p.signature}?cluster=devnet`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View proposal
                  </a>
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}
