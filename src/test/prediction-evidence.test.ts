// @vitest-environment node
import { describe, it, expect } from "vitest";
import { predictionEvidence } from "@/lib/prediction-evidence";
const start = Date.parse("2026-12-04T12:00:00Z");
const input = {
  publishedAt: new Date(start).toISOString(),
  deadline: new Date(start + 600000).toISOString(),
  target: 2,
  position: "Bullish",
};
describe("historical target evidence", () => {
  it("excludes pre-publication, publication-time, post-deadline and future samples", () => {
    const result = predictionEvidence(
      [
        { time: start - 1, price: 4 },
        { time: start, price: 4 },
        { time: start + 1, price: 1 },
        { time: start + 700000, price: 4 },
        { time: start + 400000, price: 4 },
      ],
      input,
      start + 300000,
    );
    expect(result).toMatchObject({ count: 1, reached: null, deadlinePassed: false });
  });
  it("includes the deadline boundary and preserves the first qualifying sample", () => {
    const result = predictionEvidence(
      [
        { time: start + 600000, price: 3 },
        { time: start + 100000, price: 2 },
      ],
      input,
      start + 800000,
    );
    expect(result?.reached?.time).toBe(start + 100000);
    expect(result?.count).toBe(2);
    expect(result?.deadlinePassed).toBe(true);
  });
  it("handles bearish targets and ignores invalid prices", () => {
    const result = predictionEvidence(
      [
        { time: start + 1, price: NaN },
        { time: start + 2, price: -1 },
        { time: start + 3, price: 1.5 },
      ],
      { ...input, position: "Bearish" },
      start + 500000,
    );
    expect(result?.reached?.price).toBe(1.5);
    expect(result?.count).toBe(1);
  });
  it("returns no comparison for ambiguous inputs and no match for empty coverage", () => {
    expect(predictionEvidence([], { ...input, target: NaN })).toBeNull();
    expect(predictionEvidence([], { ...input, position: "Neutral" })).toBeNull();
    expect(predictionEvidence([], input, start + 300000)).toMatchObject({
      count: 0,
      reached: null,
    });
  });
});
