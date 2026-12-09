import { useEffect, useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, Clock3, Info, Minus, X } from "lucide-react";
import { usd } from "@/lib/market-display";
import { sourceSchema } from "@/lib/resolution-input";
import { formatTimestamp } from "@/lib/theses";
import {
  settlementDisplay,
  type SettlementClose,
  type SettlementRecord,
  type SettlementStatus,
} from "@/lib/settlement-display";

const date = (value: string | null | undefined) =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(value))
    : "Not specified";

export function PredictionSettlement({
  record,
  automatic,
  pendingClaim,
  verifiedClose,
  evidenceUnavailable = false,
  children,
}: {
  record: SettlementRecord | null;
  automatic?: SettlementStatus | null | undefined;
  pendingClaim: boolean;
  verifiedClose?: SettlementClose | null | undefined;
  evidenceUnavailable?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const view = settlementDisplay(record, automatic, pendingClaim, now);
  const automated = !!automatic?.rule;
  const cg = automated && automatic.provider === "coingecko";
  const steps = [
    { label: "Published", detail: "Original terms preserved" },
    {
      label: "Tracking",
      detail: automated ? "Closing-price monitoring" : "Original criteria tracked",
    },
    {
      label: "Confirmation",
      detail: automated
        ? cg
          ? "48-hour policy"
          : "Closed-candle verification"
        : "Independent review",
    },
    { label: "Settled", detail: "Verified outcome" },
  ];
  const StatusIcon = view.verified
    ? view.tone === "positive"
      ? Check
      : view.tone === "negative"
        ? X
        : Minus
    : Clock3;
  const source =
    view.verified &&
    record?.resolution_source &&
    sourceSchema.safeParse(record.resolution_source).success
      ? record.resolution_source
      : null;
  return (
    <section
      className="resolution-panel settlement-panel"
      aria-labelledby={headingId}
      data-tone={view.tone}
    >
      <header className="settlement-heading">
        <div>
          <h2 id={headingId}>Prediction settlement</h2>
        </div>
        <span className="settlement-status" role="status">
          <StatusIcon aria-hidden="true" />
          {view.label}
        </span>
      </header>
      <dl className="settlement-metrics settlement-compact-metrics">
        <div>
          <dt>Original target</dt>
          <dd>
            {record?.target_price && record.target_price > 0
              ? usd(record.target_price)
              : "Not specified"}
          </dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>
            <time dateTime={record?.expires_at ?? undefined}>{date(record?.expires_at)}</time>
          </dd>
        </div>
        <div>
          <dt>Grading method</dt>
          <dd>{automated ? "Automatic settlement" : "Independent review"}</dd>
        </div>
      </dl>
      <details className="settlement-details">
        <summary>
          View settlement details <ChevronDown aria-hidden="true" />
        </summary>
        <div className="settlement-details-body">
          <ol className="settlement-timeline" aria-label="Settlement progress">
            {steps.map((step, index) => {
              const complete = index < view.stage || view.verified;
              return (
                <li
                  key={step.label}
                  className={
                    complete ? "is-complete" : index === view.stage ? "is-current" : "is-future"
                  }
                  aria-current={index === view.stage ? "step" : undefined}
                >
                  <span className="settlement-step-icon" aria-hidden="true">
                    {complete ? <Check /> : index === view.stage ? <Clock3 /> : <span />}
                  </span>
                  <strong>{step.label}</strong>
                  <span className="settlement-step-detail">{step.detail}</span>
                  <span className="sr-only">
                    {complete
                      ? "Complete"
                      : index === view.stage
                        ? "Current step"
                        : "Not completed"}
                  </span>
                </li>
              );
            })}
          </ol>
          <dl className="settlement-metrics settlement-result-metrics">
            <div>
              <dt>Verified close</dt>
              <dd>
                {view.verified && verifiedClose
                  ? usd(verifiedClose.price)
                  : view.verified
                    ? automated
                      ? "Unavailable"
                      : "Not applicable"
                    : "Pending"}
              </dd>
            </div>
            <div>
              <dt>Outcome</dt>
              <dd>
                {view.verified
                  ? record?.prediction_outcome === "correct"
                    ? "Correct"
                    : record?.prediction_outcome === "incorrect"
                      ? "Incorrect"
                      : "Void"
                  : "Not settled"}
              </dd>
            </div>
          </dl>
          <p className="settlement-notice">
            <Info aria-hidden="true" />
            {view.notice}
          </p>
          {view.eligibleAt && (
            <p className="settlement-timing">
              Earliest eligible check:{" "}
              <time dateTime={view.eligibleAt}>{formatTimestamp(view.eligibleAt)}</time>. Worker
              execution may follow later.
            </p>
          )}
          {evidenceUnavailable && view.verified && (
            <p className="settlement-timing">
              The retained closing-price receipt could not be loaded. No price has been substituted.
            </p>
          )}
          <footer className="settlement-footer">
            <p>
              {automated
                ? cg
                  ? `CoinGecko · ${automatic.reference?.kind === "pool" ? "Pinned pool · One-second closes" : "Saved coin ID · Hourly closes"}`
                  : "Coinbase · Original one-minute closing-price rule"
                : "Independent review · Original criteria"}
            </p>
            {source && (
              <a href={source} target="_blank" rel="noopener noreferrer">
                {automated
                  ? cg
                    ? "View CoinGecko evidence"
                    : "View Coinbase evidence"
                  : "View verification source"}{" "}
                ↗
              </a>
            )}
          </footer>

          {record?.created_at && <p>Published: {formatTimestamp(record.created_at)}</p>}
          {record?.expires_at && <p>Original deadline: {formatTimestamp(record.expires_at)}</p>}
          {record?.resolution_verified_at && (
            <p>Verified: {formatTimestamp(record.resolution_verified_at)}</p>
          )}
          {verifiedClose && view.verified && (
            <p>Retained candle close: {formatTimestamp(verifiedClose.observedAt)}</p>
          )}
          {automatic?.nextCheck && !view.verified && (
            <p>Next scheduled check: {formatTimestamp(automatic.nextCheck)}</p>
          )}
          {children}
        </div>
      </details>
    </section>
  );
}
