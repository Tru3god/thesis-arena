import { expect, it } from "vitest";
import { protectedSettlement } from "@/lib/protected-settlement";
const data = {
  record: {
    target_price: 100,
    position: "Bullish",
    created_at: "2026-12-01T00:00:00Z",
    expires_at: "2027-01-01T00:00:00Z",
    prediction_outcome: "correct",
    resolution_verified_at: "2026-12-05T00:00:00Z",
    resolution_source: "https://pro-api.coingecko.com/receipt",
    resolution_accuracy_eligible: true,
  },
  automatic: {
    rule: "cg_reach_close",
    provider: "coingecko",
    reference: {
      provider: "coingecko",
      version: 2,
      kind: "coin",
      coinId: "solana",
      intervalSeconds: 3600,
      confirmationDelaySeconds: 172800,
    },
    state: "settled",
    note: null,
    checkedAt: null,
    nextCheck: null,
  },
  receipt: {
    source: "https://pro-api.coingecko.com/receipt",
    outcome: "correct",
    range_start: "2026-12-01T00:00:00Z",
    range_end: "2026-12-01T01:00:00Z",
    candle_format: "close_seconds_open_high_low_close",
    candles: [[1796086800, 100, 110, 90, 105]],
  },
};
it("minimises authorised evidence and never substitutes a missing receipt", () => {
  const parsed = protectedSettlement({ ...data, receipt: null });
  expect(parsed.evidenceUnavailable).toBe(true);
  expect(parsed.verifiedClose).toBeNull();
  expect(parsed).not.toHaveProperty("receipt");
});
it("rejects a downgraded private confirmation policy", () => {
  expect(() =>
    protectedSettlement({
      ...data,
      automatic: {
        ...data.automatic,
        reference: { ...data.automatic.reference, confirmationDelaySeconds: 0 },
      },
    }),
  ).toThrow();
});
it("returns only the saved deciding close from matching evidence", () => {
  const stamp = Date.parse(data.receipt.range_end) / 1000;
  const parsed = protectedSettlement({
    ...data,
    receipt: { ...data.receipt, candles: [[stamp, 100, 110, 90, 105]] },
  });
  expect(parsed.verifiedClose?.price).toBe(105);
  expect(parsed).not.toHaveProperty("receipt");
  expect(JSON.stringify(parsed)).not.toContain("candles");
});
