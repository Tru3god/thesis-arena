import { PredictionSettlement } from "./prediction-settlement";
import type { ProtectedSettlement } from "@/lib/protected-settlement";
import { useId } from "react";
import { ChevronDown, Info, LockKeyhole } from "lucide-react";

/** Accept only the session-scoped response from readProtectedThesis, never public preview criteria. */
export function ProtectedSettlementPanel({
  original,
  expiresAt,
  settlement = null,
}: {
  settlement?: ProtectedSettlement | null;
  original: { target: string; invalidation: string } | null;
  expiresAt: string | null | undefined;
}) {
  const headingId = useId();
  if (!original) return null;
  if (settlement)
    return (
      <PredictionSettlement
        record={settlement.record}
        automatic={settlement.automatic}
        pendingClaim={false}
        verifiedClose={settlement.verifiedClose}
        evidenceUnavailable={settlement.evidenceUnavailable}
      >
        <p>Protected original · Available to authorised readers</p>
        <h3>Original criteria</h3>
        <p>{original.invalidation}</p>
      </PredictionSettlement>
    );
  const validDeadline = expiresAt && Number.isFinite(Date.parse(expiresAt));
  return (
    <section
      className="resolution-panel settlement-panel"
      data-tone="neutral"
      aria-labelledby={headingId}
    >
      <header className="settlement-heading">
        <div>
          <h2 id={headingId}>Prediction settlement</h2>
        </div>
        <span className="settlement-status" role="status">
          <LockKeyhole aria-hidden="true" /> Not automatically graded
        </span>
      </header>
      <dl className="settlement-metrics settlement-compact-metrics">
        <div>
          <dt>Original target</dt>
          <dd>{original.target.trim() || "None set"}</dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>
            {validDeadline ? (
              <time dateTime={expiresAt} suppressHydrationWarning>
                {new Intl.DateTimeFormat("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                }).format(new Date(expiresAt))}
              </time>
            ) : (
              "Not specified"
            )}
          </dd>
        </div>
        <div>
          <dt>Grading method</dt>
          <dd>Independent review</dd>
        </div>
      </dl>
      <details className="settlement-details">
        <summary>
          View original criteria <ChevronDown aria-hidden="true" />
        </summary>
        <div className="settlement-details-body">
          <dl className="settlement-metrics settlement-result-metrics">
            <div>
              <dt>Verified close</dt>
              <dd>Not applicable</dd>
            </div>
            <div>
              <dt>Outcome</dt>
              <dd>Not settled</dd>
            </div>
          </dl>
          <p className="settlement-notice">
            <Info aria-hidden="true" />
            Automatic price grading is not enabled for Premium/Super theses. On-chain anchoring
            verifies the original fingerprint; it does not verify the prediction’s outcome.
          </p>
          <footer className="settlement-footer">
            <p>Protected original · Available to authorised readers</p>
          </footer>

          <h3>Independent review</h3>
          <p>
            Any outcome requires independent verification against the original criteria. No
            independent review or verified outcome is recorded by this panel.
          </p>
          <h3>Original invalidation criteria</h3>
          <p>{original.invalidation}</p>
        </div>
      </details>
    </section>
  );
}
