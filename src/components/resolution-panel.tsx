import { PredictionSettlement } from "./prediction-settlement";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { Button } from "./ui/button";
import {
  resolutionHistoryQuery,
  reviewerQuery,
  requestResolution,
  reviewResolution,
  getPriceEvidence,
} from "@/lib/resolution.functions";
import {
  requestResolutionSchema,
  reviewResolutionSchema,
  type PriceEvidence,
  priceEvidenceSchema,
} from "@/lib/resolution-input";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { formatTimestamp } from "@/lib/theses";

export function ResolutionPanel({
  thesisId,
  authorId,
  resolved,
}: {
  thesisId: string;
  authorId: string | null | undefined;
  resolved: boolean;
}) {
  const { user, ready } = useSession();
  const client = useQueryClient();
  const [page, setPage] = useState(0);
  const history = useQuery(resolutionHistoryQuery(thesisId, page));
  const reviewer = useQuery({
    ...reviewerQuery(user?.id ?? ""),
    enabled: ready && !!user,
  });
  const [outcome, setOutcome] = useState<"correct" | "incorrect" | "void">("correct");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const requestId = useRef<string | null>(null);
  const [price, setPrice] = useState<PriceEvidence | null>(null);
  const [priceError, setPriceError] = useState("");
  const [checking, setChecking] = useState(false);
  const own = ready && user?.id === authorId;
  const pending = history.data?.pending;
  async function refresh() {
    await refreshThesisData(client);
  }
  async function priceCheck() {
    setPrice(null);
    setChecking(true);
    setPriceError("");
    try {
      setPrice(await getPriceEvidence({ data: { thesisId } }));
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : "Could not check the price.");
    } finally {
      setChecking(false);
    }
  }
  if (history.isPending)
    return (
      <section className="resolution-panel" aria-busy="true">
        Loading resolution record…
      </section>
    );
  if (history.isError)
    return (
      <section className="resolution-panel" role="alert">
        <p>Could not load resolution history.</p>
        <Button onClick={() => void history.refetch()}>Retry resolution record</Button>
      </section>
    );
  const record = history.data.thesis;
  if (!record)
    return (
      <section className="resolution-panel">
        <p>No settlement record is available.</p>
      </section>
    );
  const canQualify =
    !!record?.target_price &&
    record.target_price > 0 &&
    !!record.expires_at &&
    new Date(record.expires_at) > new Date(record.created_at);
  if (history.data.automatic?.rule)
    return (
      <PredictionSettlement
        record={record}
        automatic={history.data.automatic}
        pendingClaim={!!pending}
        verifiedClose={history.data.settlementClose}
        evidenceUnavailable={history.data.settlementEvidenceUnavailable}
        detailsOpen={false}
      >
        <h3>AUTOMATIC SETTLEMENT.</h3>
        <p>
          {history.data.automatic.provider === "coingecko"
            ? history.data.automatic.rule === "cg_reach_close"
              ? `A CoinGecko Analyst USD ${history.data.automatic.reference?.kind === "pool" ? "one-second" : "hourly"} close from the saved coin or pinned pool must reach the original target before the deadline.`
              : `The final fully completed CoinGecko Analyst USD ${history.data.automatic.reference?.kind === "pool" ? "one-second" : "hourly"} close before the original deadline decides the outcome.`
            : history.data.automatic.rule === "reach_close"
              ? "A Coinbase USD one-minute closing price must reach the original target before the deadline."
              : "The final fully completed Coinbase USD one-minute close before the original deadline decides the outcome."}
        </p>
        {history.data.automatic.provider === "coingecko" && (
          <p>
            <strong>48-hour confirmation policy.</strong> Each candle is graded only after 48 hours.
            No final outcome or accuracy update before its confirmation window ends.
          </p>
        )}
        <p role="status">
          {history.data.automatic.note ??
            (history.data.automatic.provider === "coingecko"
              ? "Waiting for eligible closed-candle evidence."
              : "Waiting for the settlement worker.")}
        </p>
        {history.data.automatic.reference?.kind === "coin" && (
          <p>CoinGecko coin ID: {history.data.automatic.reference.coinId}</p>
        )}
        {history.data.automatic.reference?.kind === "pool" && (
          <p style={{ overflowWrap: "anywhere" }}>
            {history.data.automatic.reference.network} · Token:{" "}
            {history.data.automatic.reference.token} · Saved pool:{" "}
            {history.data.automatic.reference.pool} · Token side:{" "}
            {history.data.automatic.reference.side}
          </p>
        )}
        {history.data.automatic.checkedAt && (
          <p>Last automatic check: {formatTimestamp(history.data.automatic.checkedAt)}</p>
        )}
        {record?.prediction_outcome && record.resolution_verified_at && (
          <p>
            <strong>{record.prediction_outcome.toUpperCase()}</strong> · Automatically verified ·{" "}
            {record.resolution_accuracy_eligible
              ? "Included in historical accuracy"
              : "Excluded from accuracy"}
          </p>
        )}
        {record?.resolution_source && (
          <a href={record.resolution_source} target="_blank" rel="noopener noreferrer">
            Closed-candle evidence
          </a>
        )}
        <p>
          Missing or unavailable price data never counts as a failed prediction. Independent review
          is deferred.
        </p>
      </PredictionSettlement>
    );
  return (
    <PredictionSettlement
      record={record}
      automatic={history.data.automatic}
      pendingClaim={!!pending}
      verifiedClose={history.data.settlementClose}
      evidenceUnavailable={history.data.settlementEvidenceUnavailable}
      detailsOpen={!resolved && (own || reviewer.data === true)}
    >
      <h3>RESOLUTION RECORD.</h3>
      <p>
        Outcome claims stay unverified until an independent reviewer checks the original target,
        deadline, reasoning and invalidation criteria.
      </p>
      {record?.prediction_outcome && (
        <div className="form-note">
          <p>
            <strong>{record.prediction_outcome.toUpperCase()}</strong> ·{" "}
            {record.resolution_verified_at ? "Verified" : "Unverified"}
            {record.resolution_accuracy_eligible === false ? " · Excluded from accuracy" : ""}
            {record.resolution_source && (
              <>
                {" "}
                ·{" "}
                <a href={record.resolution_source} target="_blank" rel="noopener noreferrer">
                  Verification source
                </a>
              </>
            )}
          </p>
        </div>
      )}
      {reviewer.data === true && ready && user && (
        <p>
          <Link to="/review">Open independent review queue</Link>
        </p>
      )}
      {(own || reviewer.data === true) && ready && user && !resolved && (
        <div className="resolution-price">
          <Button variant="outline" disabled={checking} onClick={() => void priceCheck()}>
            {checking ? "Checking…" : "Check price automatically"}
          </Button>
          <p>
            Contract predictions use CoinGecko pool evidence for their saved network and token. New
            catalog predictions use confirmed CoinGecko Analyst hourly candles; older major-asset
            predictions retain Coinbase checks. After the deadline, the check requires the exact
            final fully completed candle under that policy. A target comparison does not establish
            earlier target hits or other original conditions.
          </p>
          {price && <PriceRecord value={price} />}
          {priceError && <p role="alert">{priceError}</p>}
        </div>
      )}
      {own && !resolved && !pending && (
        <form
          className="thesis-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (lock.current) return;
            const form = new FormData(event.currentTarget);
            requestId.current ??= crypto.randomUUID();
            const parsed = requestResolutionSchema.safeParse({
              id: requestId.current,
              thesisId,
              outcome,
              explanation: form.get("explanation"),
              evidenceUrl: form.get("evidenceUrl"),
            });
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? "Check the request.");
              return;
            }
            lock.current = true;
            setBusy(true);
            setError("");
            try {
              await requestResolution({ data: parsed.data });
              setNotice("Submitted for independent review. It does not affect accuracy yet.");
              await refresh();
              requestId.current = null;
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not submit the request.");
            } finally {
              lock.current = false;
              setBusy(false);
            }
          }}
        >
          <h3>SUBMIT AN OUTCOME CLAIM</h3>
          <label>
            Claimed outcome
            <select
              value={outcome}
              onChange={(event) => setOutcome(event.target.value as typeof outcome)}
            >
              <option value="correct">Correct</option>
              <option value="incorrect">Incorrect</option>
              <option value="void">Void / unresolvable</option>
            </select>
          </label>
          <label>
            Evidence URL
            <input
              required
              type="url"
              name="evidenceUrl"
              maxLength={1000}
              placeholder="https://…"
            />
          </label>
          <label>
            Explain the outcome against the original criteria
            <textarea required name="explanation" minLength={40} maxLength={4000} rows={4} />
          </label>
          <Button disabled={busy} type="submit">
            {busy ? "Submitting…" : "Submit for review"}
          </Button>
        </form>
      )}
      {pending && (
        <div className="form-note">
          <p>
            <strong>Pending claim: {pending.claimed_outcome}</strong> · Unverified.{" "}
            {own ? "Awaiting independent review." : "Not included in accuracy."}
          </p>
        </div>
      )}
      {pending && ready && user && reviewer.data === true && !own && !resolved && (
        <form
          key={pending.id}
          className="thesis-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (lock.current) return;
            const form = new FormData(event.currentTarget);
            const submitter = (event.nativeEvent as SubmitEvent)
              .submitter as HTMLButtonElement | null;
            const parsed = reviewResolutionSchema.safeParse({
              requestId: pending.id,
              decision: submitter?.value ?? "approved",
              outcome: form.get("outcome"),
              notes: form.get("notes"),
              source: form.get("source"),
              eligible: form.get("eligible") === "on",
              criteriaConfirmed: form.get("confirmed") === "on",
              includePriceCheck: form.get("price") === "on",
              ...(price?.provider === "coingecko-onchain" ? { pricePool: price.pool } : {}),
            });
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? "Check the review.");
              return;
            }
            lock.current = true;
            setBusy(true);
            setError("");
            try {
              await reviewResolution({ data: parsed.data });
              setNotice(
                parsed.data.decision === "approved"
                  ? "Outcome verified. Public statistics have been refreshed."
                  : "Request rejected. The thesis remains unresolved.",
              );
              await refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not save the review.");
            } finally {
              lock.current = false;
              setBusy(false);
            }
          }}
        >
          <h3>INDEPENDENT REVIEW</h3>
          <p>
            Read the immutable original above and the author's evidence below. Price evidence alone
            cannot establish all criteria.
          </p>
          <label>
            Verified outcome
            <select name="outcome" defaultValue={pending.claimed_outcome}>
              <option value="correct">Correct</option>
              <option value="incorrect">Incorrect</option>
              <option value="void">Void / unresolvable</option>
            </select>
          </label>
          <label>
            Verification source
            <input name="source" type="url" maxLength={1000} defaultValue={pending.evidence_url} />
          </label>
          <label>
            Review reasoning
            <textarea required name="notes" minLength={40} maxLength={4000} rows={4} />
          </label>
          <label className="resolution-check">
            <input type="checkbox" name="confirmed" required /> I checked the original criteria,
            timing, invalidation and asset identity.
          </label>
          <label className="resolution-check">
            <input type="checkbox" name="eligible" disabled={!canQualify} /> Original criteria are
            measurable and unambiguous; include this correct/incorrect outcome in accuracy.
          </label>
          {!canQualify && (
            <p>
              This original prediction lacks an eligible numeric target or deadline. It can be
              resolved but cannot count towards accuracy.
            </p>
          )}
          <label className="resolution-check">
            <input type="checkbox" name="price" disabled={!price} /> Attach a fresh automatic price
            check to the approved audit record.
          </label>
          {record?.verification_provider === "coingecko" && (
            <p>
              A fresh CoinGecko check is required to include a new result in accuracy. Its provider
              URL becomes the primary verification source. Other evidence can support your
              reasoning; missing CoinGecko data prevents accuracy eligibility.
            </p>
          )}
          <div className="auth-actions">
            <Button disabled={busy} type="submit" name="decision" value="approved">
              Approve outcome
            </Button>
            <Button
              disabled={busy}
              type="submit"
              name="decision"
              value="rejected"
              variant="outline"
            >
              Reject request
            </Button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="resolution-history">
        {history.data.requests.length === 0 ? (
          <p>No outcome requests yet.</p>
        ) : (
          history.data.requests.map((request) => (
            <article key={request.id}>
              <h3>
                {request.status.toUpperCase()} · {request.claimed_outcome.toUpperCase()} CLAIM
              </h3>
              <p>Submitted {formatTimestamp(request.created_at)}</p>
              <p>{request.explanation}</p>
              <a href={request.evidence_url} target="_blank" rel="noopener noreferrer">
                Author evidence
              </a>
              {request.reviewed_at && (
                <>
                  <p>
                    Reviewed {formatTimestamp(request.reviewed_at)}
                    {request.reviewerHandle && (
                      <>
                        {" "}
                        by{" "}
                        <Link to="/u/$username" params={{ username: request.reviewerHandle }}>
                          @{request.reviewerHandle}
                        </Link>
                      </>
                    )}
                  </p>
                  <p>{request.review_notes}</p>
                  <p>
                    {request.verified_outcome
                      ? `Verified ${request.verified_outcome} · ${request.accuracy_eligible ? "Included in" : "Excluded from"} accuracy.`
                      : "Request rejected without resolving the thesis."}
                  </p>
                  {request.verification_source && (
                    <a href={request.verification_source} target="_blank" rel="noopener noreferrer">
                      Verification source
                    </a>
                  )}
                  {request.price_check && (
                    <details>
                      <summary>Attached price evidence</summary>
                      <PriceRecord value={request.price_check} />
                    </details>
                  )}
                </>
              )}
            </article>
          ))
        )}
      </div>
      {(page > 0 || history.data.hasMore) && (
        <div className="auth-actions">
          <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Newer reviews
          </Button>
          <span>History page {page + 1}</span>
          <Button
            variant="outline"
            disabled={!history.data.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Older reviews
          </Button>
        </div>
      )}
    </PredictionSettlement>
  );
}

function PriceRecord({ value }: { value: unknown }) {
  const parsed = priceEvidenceSchema.safeParse(value);
  if (!parsed.success)
    return (
      <p>This price record cannot be displayed. Refer to the reviewer’s verification source.</p>
    );
  const evidence = parsed.data;
  return (
    <div style={{ overflowWrap: "anywhere" }}>
      <p>
        {evidence.product}: ${evidence.price.toLocaleString("en-US", { maximumFractionDigits: 8 })}{" "}
        USD ·{" "}
        {evidence.mode === "deadline"
          ? "Deadline candle close"
          : evidence.mode === "latest_close"
            ? "Latest completed candle close"
            : "Live snapshot"}
      </p>
      {evidence.provider === "coingecko-onchain" && (
        <div>
          <p>
            CoinGecko · {evidence.identity.network} · Token: {evidence.identity.address}
          </p>
          <p>
            Pool: {evidence.pool.address} · Token side: {evidence.tokenSide}
          </p>
          <p>Pool reserves at check: ${evidence.poolReserveUsd.toLocaleString("en-US")}</p>
          <p>
            Candle starts{" "}
            {formatTimestamp(
              new Date((evidence.candle[0] - (evidence.candleFormat ? 1 : 0)) * 1000).toISOString(),
            )}
            ; closes {formatTimestamp(evidence.observedAt)}. Trading volume: $
            {evidence.candle[5].toLocaleString("en-US")}.
          </p>
          {evidence.intervalSeconds === 1 && (
            <p>Analyst one-second close · 48-hour confirmation.</p>
          )}
          <p>
            The initial check selects the highest-reserve matching pool returned by CoinGecko.
            Approval rechecks that same pool. This is pool-specific evidence selected at review
            time, not a pool fixed at publication or proof of the whole prediction. Only an
            independent review can add this outcome to accuracy.
          </p>
        </div>
      )}
      {evidence.provider === "coingecko-coin" && (
        <p>
          CoinGecko coin ID: {evidence.product} · Analyst USD hourly candle · 48-hour confirmation.
          This comparison is evidence for independent review; recent provider candles can be
          revised. It does not itself affect accuracy.
        </p>
      )}
      <p>
        Observed {formatTimestamp(evidence.observedAt)}; checked{" "}
        {formatTimestamp(evidence.checkedAt)}.
      </p>
      <p>
        {evidence.targetMet ? "Meets" : "Does not meet"} the numeric target comparison of $
        {evidence.target.toLocaleString("en-US")} USD. Recorded as evidence by the independent
        reviewer.
      </p>
      <a href={evidence.source} target="_blank" rel="noopener noreferrer">
        Price provider source
      </a>
    </div>
  );
}
