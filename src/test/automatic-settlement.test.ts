// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  authorizedJob,
  runSettlementBatch,
} from "../../supabase/functions/automatic-settlement/worker";
import { publicationInputSchema } from "@/lib/thesis-input";
import { settlementCriteria } from "@/lib/settlement-input";
const job = {
  thesisId: "id",
  lease: "lease",
  product: "BTC-USD",
  start: "2026-10-05T01:00:00Z",
  end: "2026-10-05T01:05:00Z",
};
describe("automatic settlement worker", () => {
  it("requires a strong matching job secret", async () => {
    const secret = "a".repeat(40);
    expect(
      await authorizedJob(
        new Request("https://example.com", { headers: { "x-thesis-job-secret": secret } }),
        secret,
      ),
    ).toBe(true);
    expect(await authorizedJob(new Request("https://example.com"), secret)).toBe(false);
    expect(await authorizedJob(new Request("https://example.com"), undefined)).toBe(false);
    expect(
      await authorizedJob(
        new Request("https://example.com", { headers: { "x-thesis-job-secret": "short" } }),
        "short",
      ),
    ).toBe(false);
  });
  it("forwards raw closed candles, never a caller-selected outcome", async () => {
    const candles = [[1791162000, 80, 120, 110, 110, 1]];
    const rpc = vi.fn().mockResolvedValueOnce([job]).mockResolvedValueOnce({ state: "settled" });
    const fetcher = vi.fn(async (_url: string | URL | Request) => Response.json(candles));
    expect(await runSettlementBatch(rpc, fetcher)).toEqual({
      checked: 1,
      settled: 1,
      pending: 0,
      failed: 0,
    });
    expect(String(fetcher.mock.calls[0]?.[0])).toContain("/products/BTC-USD/candles");
    expect(rpc).toHaveBeenLastCalledWith("thesis_record_settlement", {
      _thesis_id: job.thesisId,
      _lease: job.lease,
      _candles: candles,
    });
  });
  it.each([429, 500])(
    "records a retryable provider failure (%s) without an outcome",
    async (status) => {
      const rpc = vi
        .fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce({ state: "provider_error" });
      expect(
        (await runSettlementBatch(rpc, async () => new Response("Unavailable", { status })))
          .settled,
      ).toBe(0);
      expect(rpc).toHaveBeenLastCalledWith("thesis_record_settlement", {
        _thesis_id: job.thesisId,
        _lease: job.lease,
        _candles: null,
      });
    },
  );
  it("recovers malformed JSON and database rejection without losing other jobs", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce([job, { ...job, thesisId: "second" }])
      .mockRejectedValueOnce(new Error("Bad candle"))
      .mockResolvedValueOnce({ state: "provider_error" })
      .mockResolvedValueOnce({ state: "settled" });
    const summary = await runSettlementBatch(rpc, async () =>
      Response.json({ unexpected: "shape" }),
    );
    expect(summary.failed).toBe(1);
    expect(summary.settled).toBe(1);
    expect(rpc.mock.calls[2]?.[1]).toMatchObject({ _candles: null });
  });
  it("rejects hostile products and oversized work batches", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce([{ ...job, product: "../BTC" }])
      .mockResolvedValueOnce({ state: "provider_error" });
    const fetcher = vi.fn();
    expect((await runSettlementBatch(rpc, fetcher)).failed).toBe(1);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(runSettlementBatch(async () => Array(11).fill(job), fetcher)).rejects.toThrow(
      "Invalid settlement batch",
    );
  });
});
const input = {
  publication_id: "11111111-1111-4111-8111-111111111111",
  asset: "Bitcoin",
  ticker: "BTC",
  position: "Bullish",
  headline: "Bitcoin target prediction",
  reasoning: "A detailed reason for this objective price prediction.",
  conviction: 7,
  horizon: "1 month",
  target: "100000",
  evidence: [],
  market_token_id: "bitcoin",
  settlement_rule: "cg_reach_close",
  invalidation: settlementCriteria("cg_reach_close"),
};
describe("automatic publication criteria", () => {
  it("requires a supported identity, positive numeric target and canonical conditions", () => {
    expect(publicationInputSchema.safeParse(input).success).toBe(true);
    for (const change of [
      { target: "$100000" },
      { target: "0" },
      { market_token_id: "cmc-123" },
      { settlement_rule: "reach_close", invalidation: settlementCriteria("reach_close") },
      { invalidation: "Additional subjective event condition" },
    ])
      expect(publicationInputSchema.safeParse({ ...input, ...change }).success).toBe(false);
  });
});
