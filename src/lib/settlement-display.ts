import type { CgReference } from "../../supabase/functions/automatic-settlement/coingecko";

export type SettlementStatus = {
  rule: string | null;
  provider?: string | null;
  reference?: CgReference | null;
  method?: string | null;
  state?: string | null;
  note?: string | null;
  checkedAt?: string | null;
  nextCheck?: string | null;
};
export type SettlementRecord = {
  prediction_outcome?: string | null;
  resolution_verified_at?: string | null;
  resolution_source?: string | null;
  resolution_accuracy_eligible?: boolean | null;
  target_price?: number | null;
  position?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  verification_provider?: string | null;
};
export type SettlementClose = { price: number; observedAt: string; source: string };
type Display = {
  label: string;
  tone: "neutral" | "positive" | "negative" | "warning";
  stage: 0 | 1 | 2 | 3;
  verified: boolean;
  notice: string;
  eligibleAt?: string;
};
const time = (value: string | null | undefined) => (value ? Date.parse(value) : NaN);

/** Only saved verification can complete the timeline; live quotes are not inputs. */
export function settlementDisplay(
  record: SettlementRecord | null,
  automatic: SettlementStatus | null | undefined,
  pendingClaim: boolean,
  now: number | null,
): Display {
  const outcome = record?.prediction_outcome;
  const verified =
    Number.isFinite(time(record?.resolution_verified_at)) &&
    ["correct", "incorrect", "void"].includes(outcome ?? "");
  if (verified)
    return {
      label: `Settled — ${outcome === "correct" ? "Correct" : outcome === "incorrect" ? "Incorrect" : "Void"}`,
      tone: outcome === "correct" ? "positive" : outcome === "incorrect" ? "negative" : "neutral",
      stage: 3,
      verified: true,
      notice: record?.resolution_accuracy_eligible
        ? "Verified outcome · Included in historical accuracy."
        : "Verified outcome · Excluded from accuracy.",
    };
  if (outcome || automatic?.state === "settled")
    return {
      label: "Awaiting verification",
      tone: "neutral",
      stage: 2,
      verified: false,
      notice: "A saved outcome without a verified record is not a confirmed settlement.",
    };
  if (automatic?.state === "data_gap" || automatic?.state === "provider_error")
    return {
      label: automatic.state === "data_gap" ? "Data gap" : "Provider unavailable",
      tone: "warning",
      stage: 1,
      verified: false,
      notice:
        "Missing or unavailable price data never counts as a failed prediction. Verification will retry.",
    };
  if (!automatic?.rule)
    return {
      label: pendingClaim ? "Awaiting independent review" : "Tracking",
      tone: "neutral",
      stage: pendingClaim ? 2 : 1,
      verified: false,
      notice:
        "An independent reviewer must verify the original criteria. A price comparison alone does not settle this thesis.",
    };
  if (automatic.state === "checking")
    return {
      label: "Checking evidence",
      tone: "neutral",
      stage: 2,
      verified: false,
      notice:
        "The worker is checking saved closing-price evidence. No verified outcome has been recorded yet.",
    };
  const cg = automatic.provider === "coingecko";
  const fallbackInterval = automatic.reference?.kind === "pool" ? 1 : 3600;
  const step = (automatic.reference?.intervalSeconds ?? fallbackInterval) * 1000;
  const delay = 172800000;
  const publication = time(record?.created_at);
  const deadline = time(record?.expires_at);
  const close =
    automatic.rule === "cg_deadline_close"
      ? Math.floor(deadline / step) * step
      : Math.ceil(publication / step) * step + step;
  if (cg && now !== null && Number.isFinite(close) && now >= close && now < close + delay)
    return {
      label: "Awaiting confirmation",
      tone: "neutral",
      stage: 2,
      verified: false,
      eligibleAt: new Date(close + delay).toISOString(),
      notice:
        "A target crossing is provisional until its candle passes the 48-hour confirmation policy. A verified outcome must still be recorded.",
    };
  if (
    cg &&
    now !== null &&
    Number.isFinite(deadline) &&
    now >= Math.floor(deadline / step) * step + delay
  )
    return {
      label: "Awaiting settlement",
      tone: "neutral",
      stage: 2,
      verified: false,
      notice:
        "The deadline confirmation window has ended. A verified closing-price outcome has not yet been recorded.",
    };
  return {
    label: "Tracking",
    tone: "neutral",
    stage: 1,
    verified: false,
    notice: cg
      ? "Each candle has a 48-hour confirmation delay. Live prices do not determine verified outcomes."
      : "Only the original Coinbase one-minute closing-price rule determines this prediction. Live prices do not settle it.",
  };
}

/** Extract the deciding close from the retained receipt, never from current prices. */
export function recordedSettlementClose(
  record: SettlementRecord | null,
  automatic: SettlementStatus | null | undefined,
  evidence: {
    source: string;
    outcome: string | null;
    range_start: string;
    range_end: string;
    candle_format?: string | null;
    candles: unknown;
  } | null,
): SettlementClose | null {
  if (
    !record ||
    !automatic?.rule ||
    !evidence ||
    !Number.isFinite(time(record.resolution_verified_at)) ||
    !["correct", "incorrect"].includes(record.prediction_outcome ?? "") ||
    evidence.outcome !== record.prediction_outcome ||
    evidence.source !== record.resolution_source ||
    !Array.isArray(evidence.candles) ||
    evidence.candles.length > 1000 ||
    !record.target_price ||
    !["Bullish", "Bearish"].includes(record.position ?? "")
  )
    return null;
  const cg = automatic.provider === "coingecko";
  const start = time(evidence.range_start) / 1000;
  const end = time(evidence.range_end) / 1000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const format =
    automatic.reference?.kind === "pool"
      ? "close_seconds_open_high_low_close_volume"
      : "close_seconds_open_high_low_close";
  if (cg && evidence.candle_format !== format) return null;
  const candles = evidence.candles
    .flatMap((row: unknown) => {
      if (
        !Array.isArray(row) ||
        row.length !== (cg && automatic.reference?.kind !== "pool" ? 5 : 6) ||
        row.some((v) => typeof v !== "number" || !Number.isFinite(v)) ||
        row[4] <= 0
      )
        return [];
      const stamp = row[0] + (cg ? 0 : 60);
      return stamp > start && stamp <= end ? [{ stamp, price: row[4] as number }] : [];
    })
    .sort((a, b) => a.stamp - b.stamp);
  const meets = (price: number) =>
    record.position === "Bullish" ? price >= record.target_price! : price <= record.target_price!;
  const candle =
    automatic.rule.endsWith("deadline_close") || automatic.rule === "deadline_close"
      ? candles.find((c) => c.stamp === end && meets(c.price) === (evidence.outcome === "correct"))
      : evidence.outcome === "correct"
        ? candles.find((c) => meets(c.price))
        : candles.at(-1);
  return candle
    ? {
        price: candle.price,
        observedAt: new Date(candle.stamp * 1000).toISOString(),
        source: evidence.source,
      }
    : null;
}
