import type { PricePoint } from "./market-input";

// A sampled comparison is evidence for review, never an automatic resolution.
export function predictionEvidence(
  points: PricePoint[],
  input: { publishedAt: string; deadline: string; target: number; position: string },
  now = Date.now(),
) {
  const start = Date.parse(input.publishedAt);
  const deadline = Date.parse(input.deadline);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(deadline) ||
    deadline <= start ||
    !Number.isFinite(input.target) ||
    input.target <= 0 ||
    !["Bullish", "Bearish"].includes(input.position)
  )
    return null;
  const end = Math.min(deadline, now);
  const samples = points
    .filter(
      (p) =>
        Number.isFinite(p.time) &&
        Number.isFinite(p.price) &&
        p.price > 0 &&
        p.time > start &&
        p.time <= end,
    )
    .sort((a, b) => a.time - b.time);
  const reached = samples.find((p) =>
    input.position === "Bullish" ? p.price >= input.target : p.price <= input.target,
  );
  return {
    count: samples.length,
    first: samples[0] ?? null,
    last: samples.at(-1) ?? null,
    reached: reached ?? null,
    deadlinePassed: now >= deadline,
  };
}
