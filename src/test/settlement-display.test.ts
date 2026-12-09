import { describe, expect, it } from "vitest";
import {
  recordedSettlementClose,
  settlementDisplay,
  type SettlementStatus,
} from "@/lib/settlement-display";

const record = {
  created_at: "2026-12-09T12:00:00.500Z",
  expires_at: "2027-01-09T12:00:00Z",
  target_price: 100,
  position: "Bullish",
  prediction_outcome: null,
  resolution_verified_at: null,
  resolution_source: null,
};
const cg: SettlementStatus = {
  rule: "cg_reach_close",
  provider: "coingecko",
  state: "waiting",
  reference: {
    provider: "coingecko",
    version: 2,
    kind: "coin",
    coinId: "solana",
    intervalSeconds: 3600,
    confirmationDelaySeconds: 172800,
  },
};
const now = (s: string) => Date.parse(s);
describe("truthful settlement progress", () => {
  it("tracks until a fully contained candle closes and then waits its full confirmation window", () => {
    expect(settlementDisplay(record, cg, false, now("2026-12-09T13:59:59Z"))).toMatchObject({
      stage: 1,
      label: "Tracking",
      verified: false,
    });
    expect(settlementDisplay(record, cg, false, now("2026-12-09T14:00:00Z"))).toMatchObject({
      stage: 2,
      label: "Awaiting confirmation",
      eligibleAt: "2026-12-11T14:00:00.000Z",
    });
    expect(settlementDisplay(record, cg, false, now("2026-12-11T13:59:59.999Z"))).toMatchObject({
      stage: 2,
      verified: false,
    });
    expect(settlementDisplay(record, cg, false, now("2026-12-11T14:00:00Z"))).toMatchObject({
      stage: 1,
      label: "Tracking",
      verified: false,
    });
  });
  it("uses the final hourly close for deadline confirmation and does not fabricate settlement after the wait", () => {
    const status = { ...cg, rule: "cg_deadline_close" };
    expect(settlementDisplay(record, status, false, now("2027-01-09T13:00:00Z"))).toMatchObject({
      label: "Awaiting confirmation",
      eligibleAt: "2027-01-11T12:00:00.000Z",
    });
    expect(settlementDisplay(record, status, false, now("2027-01-11T12:00:00Z"))).toMatchObject({
      label: "Awaiting settlement",
      verified: false,
      stage: 2,
    });
  });
  it("uses one-second pool boundaries without treating them as hourly", () => {
    const pool: SettlementStatus = {
      ...cg,
      reference: {
        provider: "coingecko",
        version: 2,
        kind: "pool",
        network: "solana",
        token: "token",
        pool: "pool",
        side: "quote",
        intervalSeconds: 1,
        confirmationDelaySeconds: 172800,
      },
    };
    expect(settlementDisplay(record, pool, false, now("2026-12-09T12:00:02Z"))).toMatchObject({
      label: "Awaiting confirmation",
      eligibleAt: "2026-12-11T12:00:02.000Z",
    });
  });
  it.each(["data_gap", "provider_error"])("keeps %s pending and does not infer a loss", (state) => {
    expect(settlementDisplay(record, { ...cg, state }, false, now("2027-02-01"))).toMatchObject({
      stage: 1,
      verified: false,
      tone: "warning",
    });
  });
  it("does not call a saved claim or queue flag a verified outcome", () => {
    expect(
      settlementDisplay(
        { ...record, prediction_outcome: "correct" },
        { ...cg, state: "settled" },
        false,
        now("2027-02-01"),
      ),
    ).toMatchObject({ label: "Awaiting verification", verified: false, stage: 2 });
  });
  it("requires a verification timestamp and distinguishes correct, incorrect and excluded void results", () => {
    for (const [outcome, tone] of [
      ["correct", "positive"],
      ["incorrect", "negative"],
      ["void", "neutral"],
    ] as const)
      expect(
        settlementDisplay(
          {
            ...record,
            prediction_outcome: outcome,
            resolution_verified_at: "2027-01-12T00:00:00Z",
            resolution_accuracy_eligible: false,
          },
          cg,
          false,
          now("2027-02-01"),
        ),
      ).toMatchObject({
        verified: true,
        stage: 3,
        tone,
        notice: expect.stringContaining("Excluded from accuracy"),
      });
  });
  it("retains legacy Coinbase behavior without adding the CoinGecko wait", () => {
    const view = settlementDisplay(
      record,
      { rule: "reach_close", state: "waiting" },
      false,
      now("2026-12-09T15:00:00Z"),
    );
    expect(view).toMatchObject({ label: "Tracking", verified: false });
    expect(view.notice).not.toContain("48-hour");
  });
  it("keeps independent claims unverified and shows review rather than an automatic delay", () => {
    const view = settlementDisplay(record, null, true, now("2027-02-01"));
    expect(view).toMatchObject({ label: "Awaiting independent review", stage: 2, verified: false });
    expect(view.notice).not.toContain("48-hour");
  });
});

const start = Date.parse("2026-12-01T00:00:00Z") / 1000;
const verified = {
  ...record,
  created_at: "2026-12-01T00:00:00Z",
  prediction_outcome: "correct",
  resolution_verified_at: "2026-12-05T00:00:00Z",
  resolution_source: "https://pro-api.coingecko.com/receipt",
};
const receipt = {
  source: verified.resolution_source,
  outcome: "correct",
  range_start: new Date(start * 1000).toISOString(),
  range_end: new Date((start + 10800) * 1000).toISOString(),
  candle_format: "close_seconds_open_high_low_close",
  candles: [
    [start + 10800, 100, 110, 90, 105],
    [start + 3600, 90, 100, 80, 95],
    [start + 7200, 95, 110, 90, 101],
    [start - 3600, 90, 120, 80, 119],
  ],
};
describe("retained deciding close", () => {
  it("shows the first eligible target-reaching close, not a later/live price or an extra provider candle", () => {
    expect(recordedSettlementClose(verified, cg, receipt)).toEqual({
      price: 101,
      observedAt: new Date((start + 7200) * 1000).toISOString(),
      source: receipt.source,
    });
  });
  it("uses only the final candle for a deadline rule", () => {
    expect(
      recordedSettlementClose(
        { ...verified, prediction_outcome: "incorrect" },
        { ...cg, rule: "cg_deadline_close" },
        {
          ...receipt,
          outcome: "incorrect",
          candles: [
            [start + 3600, 100, 120, 90, 110],
            [start + 10800, 90, 100, 80, 95],
          ],
        },
      ),
    ).toMatchObject({ price: 95, observedAt: new Date((start + 10800) * 1000).toISOString() });
  });
  it("retains Coinbase timestamp semantics and excludes extra candles", () => {
    const result = recordedSettlementClose(
      { ...verified, resolution_source: receipt.source },
      { rule: "reach_close" },
      {
        ...receipt,
        candle_format: null,
        range_end: new Date((start + 120) * 1000).toISOString(),
        candles: [
          [start - 60, 80, 120, 100, 110, 10],
          [start, 80, 120, 100, 105, 10],
        ],
      },
    );
    expect(result).toMatchObject({
      price: 105,
      observedAt: new Date((start + 60) * 1000).toISOString(),
    });
  });
  it("handles bearish targets in the original direction", () => {
    expect(
      recordedSettlementClose({ ...verified, position: "Bearish" }, cg, receipt),
    ).toMatchObject({ price: 95 });
  });
  it("leaves absent, unrelated, provisional or malformed receipts without a displayed price", () => {
    expect(recordedSettlementClose(verified, cg, null)).toBeNull();
    expect(recordedSettlementClose(record, cg, receipt)).toBeNull();
    for (const bad of [
      { ...receipt, source: "https://other.example" },
      { ...receipt, outcome: "incorrect" },
      { ...receipt, candle_format: "unknown" },
      { ...receipt, candles: [[start + 3600, 90, 100, 80, "bad"]] },
    ])
      expect(recordedSettlementClose(verified, cg, bad)).toBeNull();
  });
});
