import { useState, useEffect } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { useThesisWallet } from "./wallet/context";
import {
  browseResearchBounties,
  readResearchBounty,
  listResearchSubmissions,
  listPublicResearchSubmissions,
  prepareResearchSubmission,
  sendResearchSubmission,
  refreshResearchSubmission,
} from "@/lib/research-submissions.functions";
import type { BountySubmission } from "@/lib/research-bounties/model";
import { displayAtomic } from "@/lib/research-price";
import { Button } from "./ui/button";
import { HostBountyReview } from "./research-awards";
import { ResearchExpiry } from "./research-expiry";

export function FundedBounties() {
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["funded-research-bounties", page],
    queryFn: () => browseResearchBounties({ data: { page } }),
  });
  return (
    <>
      <p className="research-hub-notice">Devnet research trials · Test funds only</p>
      {q.isPending ? (
        <p role="status">Loading funded bounties…</p>
      ) : q.isError ? (
        <div role="alert">
          <p>{q.error.message}</p>
          <Button variant="outline" onClick={() => void q.refetch()}>
            Retry
          </Button>
        </div>
      ) : q.data.items.length ? (
        <div className="research-hub-grid">
          {q.data.items.map((item) => (
            <article className="research-request-card" key={item.funding.request_id}>
              <div className="research-request-meta">
                <span>BOUNTY · DEVNET</span>
                <span>{item.phase.replaceAll("_", " ")}</span>
              </div>
              <ResearchExpiry deadline={item.funding.deadline} />
              <h2>{item.brief.title}</h2>
              {hasBountyCopy(item.brief.brief) && <p>{item.brief.brief}</p>}
              <p>by @{item.author.username}</p>
              <dl>
                <div>
                  <dt>Secured budget</dt>
                  <dd>
                    {displayAtomic(
                      String(item.funding.gross_slots.reduce<number>((n, g) => n + Number(g), 0)),
                    )}{" "}
                    test USDC
                  </dd>
                </div>
                <div>
                  <dt>Intended winners</dt>
                  <dd>{item.brief.winner_count}</dd>
                </div>
                <div>
                  <dt>Deadline</dt>
                  <dd>{new Date(item.funding.deadline).toLocaleString()}</dd>
                </div>
              </dl>
              <Button variant="outline" asChild>
                <Link to="/research/$id" params={{ id: item.funding.request_id }}>
                  View bounty
                </Link>
              </Button>
            </article>
          ))}
        </div>
      ) : (
        <div className="research-hub-empty">
          <h2>No funded research requests yet</h2>
          <p>Verified funded bounties will appear here.</p>
        </div>
      )}
      <div className="research-hub-actions">
        <Button
          variant="outline"
          disabled={!page || q.isFetching}
          onClick={() => setPage((p) => p - 1)}
        >
          Previous
        </Button>
        <span>Page {page + 1}</span>
        <Button
          variant="outline"
          disabled={!q.data?.hasMore || q.isFetching}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </Button>
      </div>
    </>
  );
}
export function MyResearchSubmissions() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["my-research-submissions", user?.id],
    queryFn: () => listResearchSubmissions({ data: {} }),
    enabled: !!user,
  });
  return (
    <>
      {q.isPending ? (
        <p role="status">Loading submissions…</p>
      ) : q.isError ? (
        <div role="alert">
          <p>{q.error.message}</p>
          <Button variant="outline" onClick={() => void q.refetch()}>
            Retry
          </Button>
        </div>
      ) : q.data.length ? (
        <div className="research-hub-grid">
          {q.data.map((s) => (
            <article className="research-request-card" key={s.id}>
              <span className="eyebrow">{s.status}</span>
              <h2>{s.title}</h2>
              <p>{new Date(s.created_at).toLocaleString()}</p>
              <Button variant="outline" asChild>
                <Link to="/research/$id" params={{ id: s.request_id }} hash={`submission-${s.id}`}>
                  View submission
                </Link>
              </Button>
            </article>
          ))}
        </div>
      ) : (
        <div className="research-hub-empty">
          <h2>No submissions yet</h2>
          <p>Browse funded bounties to find your next research brief.</p>
        </div>
      )}
    </>
  );
}
export function BountyDetail({ id }: { id: string }) {
  const { user } = useSession(),
    client = useQueryClient();
  const q = useQuery({
    queryKey: ["research-bounty", id],
    queryFn: () => readResearchBounty({ data: { id } }),
  });
  const submissions = useInfiniteQuery({
    queryKey: ["research-bounty-submissions", id, user?.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      user
        ? listResearchSubmissions({ data: { requestId: id, page: pageParam } })
        : listPublicResearchSubmissions({ data: { requestId: id, page: pageParam } }),
    getNextPageParam: (last, pages) =>
      last.length === 100 && pages.length <= 10000 ? pages.length : undefined,
  });
  const listing = q.data;
  const pending = useQuery({
    queryKey: ["research-bounty-submissions", id, user?.id, "pending"],
    enabled: Boolean(user && listing && user.id !== listing.funding.user_id),
    queryFn: () => listResearchSubmissions({ data: { requestId: id, pendingOnly: true } }),
  });
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["research-bounty-submissions", id] }),
      client.invalidateQueries({ queryKey: ["my-research-submissions"] }),
    ]);
  };
  const mine = (pending.data ?? []).filter(
    (s) => s.user_id === user?.id && (s.status === "prepared" || s.status === "submitted"),
  );
  const rows = Array.from(
    new Map(
      [...(submissions.data?.pages.flat() ?? []), ...mine].map((row) => [row.id, row]),
    ).values(),
  );
  rows.sort(
    (a, b) =>
      Number(b.status === "prepared" || b.status === "submitted") -
      Number(a.status === "prepared" || a.status === "submitted"),
  );
  return (
    <div className="container research-hub research-bounty-page">
      <Link to="/research">← Research Hub</Link>
      <header>
        <p className="eyebrow">Research bounty · Solana devnet</p>
        <h1>{listing?.brief.title ?? "Bounty details"}</h1>
      </header>
      {q.isPending ? (
        <p role="status">Loading bounty…</p>
      ) : q.isError ? (
        <p role="alert">{q.error.message}</p>
      ) : !listing ? (
        <p>This funded bounty was not found.</p>
      ) : (
        <>
          <section
            className="research-request-card research-bounty-overview"
            aria-label="Bounty brief"
          >
            <p className="eyebrow">
              {listing.phase.replaceAll("_", " ")} · @{listing.author.username}
            </p>
            <BountyOverviewField title="Brief" value={listing.brief.brief} />
            <BountyOverviewField title="Deliverables" value={listing.brief.deliverables} />
            <BountyOverviewField title="Judging criteria" value={listing.brief.judging_criteria} />
            <h3>Rewards</h3>
            <p>Legacy devnet: 2% fee on awards</p>
            <ol>
              {listing.funding.gross_slots.map((g, i) => (
                <li key={i}>
                  Winner {i + 1}: {displayAtomic(String(BigInt(g) - (BigInt(g) * 200n) / 10000n))}{" "}
                  test USDC after fee
                </li>
              ))}
            </ol>
            <p>Deadline: {new Date(listing.funding.deadline).toLocaleString()}</p>
            <p>
              {listing.brief.result_visibility === "private"
                ? "Private research: author, bounty host and authorized reviewers only."
                : "Confirmed research is public."}
            </p>
          </section>
          <section
            className="research-bounty-submissions"
            aria-labelledby="bounty-submissions-heading"
          >
            <h2 id="bounty-submissions-heading">Submissions</h2>
            {submissions.isError ? (
              <p role="alert">{submissions.error.message}</p>
            ) : submissions.isPending ? (
              <p role="status">Loading submissions…</p>
            ) : rows.length ? (
              rows.map((s) => (
                <SubmissionRecord
                  key={s.id}
                  row={s}
                  own={s.user_id === user?.id}
                  canPrepare={listing.phase === "open" && listing.submissionsEnabled}
                  refresh={refresh}
                />
              ))
            ) : (
              <p>No visible submissions yet.</p>
            )}
            {submissions.hasNextPage && (
              <Button
                variant="outline"
                disabled={submissions.isFetching}
                onClick={() => void submissions.fetchNextPage()}
              >
                {submissions.isFetchingNextPage ? "Loading…" : "Load more submissions"}
              </Button>
            )}
          </section>
          {user && listing.funding.user_id === user.id ? (
            <div className="research-request-card research-bounty-review">
              <HostBountyReview requestId={id} userId={user.id} />
            </div>
          ) : listing.phase !== "open" ? (
            <p>Submissions are closed.</p>
          ) : !listing.submissionsEnabled ? (
            <p>Devnet submission signing is not enabled yet.</p>
          ) : !user ? (
            <Button asChild>
              <Link to="/auth" search={{ next: `/research/${id}` }}>
                Sign in to submit research
              </Link>
            </Button>
          ) : pending.isError ? (
            <p role="alert">{pending.error.message}</p>
          ) : pending.isSuccess && !mine.length ? (
            <section className="research-request-card">
              <SubmissionEditor requestId={id} refresh={refresh} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
function BountyOverviewField({ title, value }: { title: string; value?: string | null }) {
  return (
    <section>
      <h3>{title}</h3>
      <p className="research-bounty-copy">{hasBountyCopy(value) ? value : "Not specified"}</p>
    </section>
  );
}

function hasBountyCopy(value: string | null | undefined) {
  const copy = value?.trim();
  return Boolean(copy && copy.toLowerCase() !== "none");
}

function SubmissionRecord({
  row,
  own,
  canPrepare = false,
  refresh,
}: {
  row: BountySubmission;
  own: boolean;
  canPrepare?: boolean;
  refresh: () => Promise<void>;
}) {
  const wallet = useThesisWallet();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ack, setAck] = useState(false);
  const pending = row.status === "prepared" || row.status === "submitted";
  useEffect(() => {
    if (!own || row.status !== "submitted") return;
    const timer = setInterval(() => {
      refreshResearchSubmission({ data: { id: row.id } })
        .then(refresh)
        .catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [own, row.status, row.id, refresh]);
  async function act(kind: "sign" | "refresh" | "retry" | "prepare") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (kind === "refresh") await refreshResearchSubmission({ data: { id: row.id } });
      else if (kind === "retry") await sendResearchSubmission({ data: { id: row.id } });
      else if (kind === "prepare") {
        await prepareResearchSubmission({
          data: {
            id: row.id,
            requestId: row.request_id,
            title: row.title,
            content: row.content,
            evidenceUrl: row.evidence_url ?? null,
          },
        });
      } else {
        if (!ack || !row.unsigned_wire || !row.expires_at || !wallet.signBountySubmission)
          throw new Error("Open your THESIS wallet and review the submission first.");
        const signedWire = await wallet.signBountySubmission({
          wire: row.unsigned_wire,
          address: row.researcher_address,
          expires: Date.parse(row.expires_at),
        });
        await sendResearchSubmission({ data: { id: row.id, signedWire } });
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Submission could not complete. Check its status before retrying.",
      );
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  return (
    <article className="research-request-card" id={`submission-${row.id}`}>
      <div className="research-request-meta">
        <span>{row.status}</span>
        {row.created_at && (
          <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
        )}
      </div>
      <h3>{row.title}</h3>
      <details open={pending || undefined}>
        <summary>Read research</summary>
        <p className="research-bounty-copy">{row.content}</p>
      </details>
      {row.evidence_url && (
        <a href={row.evidence_url} target="_blank" rel="noopener noreferrer">
          View supporting source
        </a>
      )}
      {row.signature && (
        <a
          href={`https://explorer.solana.com/tx/${row.signature}?cluster=devnet`}
          target="_blank"
          rel="noopener noreferrer"
        >
          View devnet transaction
        </a>
      )}
      {own && pending && (
        <>
          {row.status === "prepared" && row.unsigned_wire && (
            <>
              <p>Only a fingerprint of your research goes on-chain.</p>
              {row.fee_lamports != null && (
                <p>
                  Estimated network fee:{" "}
                  {(Number(row.fee_lamports) / 1e9).toLocaleString(undefined, {
                    maximumFractionDigits: 9,
                  })}{" "}
                  test SOL
                  {row.rent_lamports
                    ? ` · Entry account rent: ${(Number(row.rent_lamports) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 9 })} test SOL`
                    : ""}
                </p>
              )}
              <label className="research-submission-ack">
                <input
                  type="checkbox"
                  checked={ack}
                  disabled={busy}
                  onChange={(e) => setAck(e.target.checked)}
                />
                I agree to the bounty terms.
              </label>
              <Button
                disabled={busy || !ack || wallet.status !== "ready" || !wallet.signBountySubmission}
                onClick={() => void act("sign")}
              >
                Sign and submit research
              </Button>
              {wallet.status !== "ready" && <Link to="/wallet">Open wallet</Link>}
            </>
          )}
          <div className="research-hub-actions">
            {canPrepare && row.status === "prepared" && !row.unsigned_wire && (
              <Button disabled={busy} onClick={() => void act("prepare")}>
                Prepare signing
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => void act("refresh")}>
              {busy ? "Checking…" : "Check status"}
            </Button>
            {row.status === "submitted" && (
              <Button variant="outline" disabled={busy} onClick={() => void act("retry")}>
                Retry same transaction
              </Button>
            )}
          </div>
          <p>
            {row.status === "submitted"
              ? "Waiting for confirmation."
              : row.unsigned_wire
                ? "If signing expires, check status."
                : "Research saved. Prepare signing to continue."}
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
function SubmissionEditor({
  requestId,
  refresh,
}: {
  requestId: string;
  refresh: () => Promise<void>;
}) {
  const [id, setId] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      className="research-request-form research-submission-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setError("");
        try {
          await prepareResearchSubmission({
            data: {
              id,
              requestId,
              title: String(form.get("title")),
              content: String(form.get("content")),
              evidenceUrl: String(form.get("evidence")) || null,
            },
          });
          setId(crypto.randomUUID());
          await refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not prepare your research.");
        } finally {
          setBusy(false);
          await refresh();
        }
      }}
    >
      <h3>Submit research</h3>
      <fieldset disabled={busy}>
        <label>
          Research title
          <input name="title" maxLength={160} required />
        </label>
        <label>
          Your research
          <textarea name="content" rows={8} maxLength={20000} required />
        </label>
        <label>
          Supporting source (optional)
          <input name="evidence" type="url" maxLength={2000} placeholder="https://" />
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>{busy ? "Preparing…" : "Review submission"}</Button>
      <p>Submitting only requires test SOL for network costs.</p>
    </form>
  );
}
