import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { getTokenChart, getOnchainChart } from "@/lib/market.functions";
import type { TokenIdentity } from "@/lib/market-input";
import { predictionEvidence } from "@/lib/prediction-evidence";
import { usd } from "@/lib/market-display";

export function PredictionEvidence({
  token,
  publishedAt,
  deadline,
  target,
  position,
}: {
  token: TokenIdentity;
  publishedAt: string;
  deadline: string | null;
  target: number | null;
  position: string;
}) {
  const [requested, setRequested] = useState(false);
  const age = (Date.now() - Date.parse(publishedAt)) / 86400000;
  const days: 1 | 7 | 30 | 90 = age < 1 ? 1 : age < 7 ? 7 : age < 30 ? 30 : 90;
  const eligible =
    deadline !== null &&
    target !== null &&
    predictionEvidence([], { publishedAt, deadline, target, position }) !== null;
  const history = useQuery({
    queryKey: ["token-chart", token.id, days],
    queryFn: () =>
      token.onchain
        ? getOnchainChart({ data: { ...token.onchain, days } })
        : getTokenChart({ data: { tokenId: token.id, days } }),
    enabled: requested && eligible,
    staleTime: 300000,
    retry: false,
  });
  const evidence =
    history.data && deadline && target !== null
      ? predictionEvidence(history.data.points, { publishedAt, deadline, target, position })
      : null;
  return (
    <details className="tracking-disclosure" aria-label="Historical target evidence">
      <summary>
        <ChevronDown size={18} aria-hidden="true" />
        <span>Historical target evidence</span>
        <span className="tracking-disclosure-overview">
          {eligible && history.data?.stale ? "Cached history · " : ""}
          {!eligible
            ? "Numeric target and original deadline required"
            : history.isFetching
              ? "Checking history…"
              : history.isError
                ? "History unavailable"
                : evidence
                  ? evidence.reached
                    ? `A returned sample reached target · ${evidence.count} samples checked`
                    : evidence.count
                      ? `No returned sample reached target · ${evidence.count} samples checked`
                      : "No samples in the prediction window"
                  : "History not checked yet"}
        </span>
        <small className="tracking-evidence-caveat">
          Sampled history can miss intraperiod moves; outcome remains unverified.
        </small>
      </summary>
      <div className="tracking-disclosure-body">
        {!eligible ? (
          <p>A numeric target and a valid original deadline are needed for this comparison.</p>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={history.isFetching}
              onClick={() => {
                setRequested(true);
                if (requested) void history.refetch();
              }}
            >
              {history.isFetching
                ? "Checking history…"
                : requested
                  ? "Refresh historical evidence"
                  : "Check historical evidence"}
            </Button>
            {history.isError ? (
              <p role="status">Historical evidence is unavailable. No outcome has been assigned.</p>
            ) : evidence && history.data ? (
              <>
                <p>
                  {history.data.source} · Retrieved{" "}
                  {new Date(history.data.retrievedAt).toLocaleString()}
                  {history.data.stale ? " · History may be delayed" : ""}
                </p>
                <p>
                  {evidence.reached
                    ? `A historical sample was at or beyond the original target: ${usd(evidence.reached.price)} at ${new Date(evidence.reached.time).toLocaleString()}.`
                    : evidence.count
                      ? "No returned sample reached the original target. This does not establish that the target was never reached."
                      : "No historical samples are available within the publication-to-deadline window yet."}
                </p>
                {evidence.first && evidence.last && (
                  <p>
                    {evidence.count} samples checked from{" "}
                    {new Date(evidence.first.time).toLocaleString()} to{" "}
                    {new Date(evidence.last.time).toLocaleString()}.
                  </p>
                )}
                <p>
                  {evidence.deadlinePassed
                    ? "The original deadline has passed."
                    : "The original deadline is still ahead."}
                  {age > 90
                    ? " Only the most recent 90 days were requested; earlier history is not covered."
                    : ""}
                </p>
              </>
            ) : null}
          </>
        )}
        <p className="quiet-copy">
          Only returned samples after publication and at or before the original deadline are
          compared. Gaps and intraperiod price movements may be missed. This does not evaluate
          free-form invalidation, prove a deadline closing price, resolve the thesis or change
          verified accuracy.
        </p>
      </div>
    </details>
  );
}
