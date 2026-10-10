// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { checkPrice, type PricePrediction } from "@/lib/price-evidence.server";
import { requestResolutionSchema, reviewResolutionSchema } from "@/lib/resolution-input";
const now = new Date("2026-10-03T12:00:00Z");
const prediction: PricePrediction = {
  ticker: "BTC",
  asset_name: "Bitcoin",
  position: "Bullish",
  target_price: 100,
  expires_at: "2026-10-04T12:00:00Z",
  created_at: "2026-10-01T12:00:00Z",
};
const fetcher = (data: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(data), { status }));
describe("Automatic price evidence", () => {
  it("compares a live price without creating a verified outcome", async () => {
    const f = fetcher({ price: "101.25", time: now.toISOString() });
    const result = await checkPrice(prediction, f, now);
    expect(result).toMatchObject({ mode: "live", price: 101.25, targetMet: true, currency: "USD" });
    expect(result).not.toHaveProperty("prediction_outcome");
    expect(f.mock.calls[0]![0]).toBe("https://api.exchange.coinbase.com/products/BTC-USD/ticker");
    expect(f.mock.calls[0]![1]?.redirect).toBe("manual");
  });
  it("uses bearish comparison including equality", async () => {
    expect(
      (
        await checkPrice(
          { ...prediction, position: "Bearish" },
          fetcher({ price: "100", time: now.toISOString() }),
          now,
        )
      ).targetMet,
    ).toBe(true);
    expect(
      (
        await checkPrice(
          { ...prediction, position: "Bearish" },
          fetcher({ price: "101", time: now.toISOString() }),
          now,
        )
      ).targetMet,
    ).toBe(false);
  });
  it("requires an allowlisted matching asset identity before fetching", async () => {
    const f = fetcher({});
    for (const p of [
      { ...prediction, asset_name: "Wrapped Bitcoin" },
      { ...prediction, ticker: "AAPL" },
      { ...prediction, ticker: "../../admin" },
    ])
      await expect(checkPrice(p, f, now)).rejects.toThrow("asset identity");
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects missing targets and invalid publication windows", async () => {
    const f = fetcher({});
    for (const p of [
      { ...prediction, target_price: null },
      { ...prediction, target_price: -1 },
      { ...prediction, expires_at: null },
      { ...prediction, created_at: "invalid" },
      { ...prediction, expires_at: prediction.created_at },
    ])
      await expect(checkPrice(p, f, now)).rejects.toThrow("numeric target");
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects stale and future quotes", async () => {
    for (const time of ["2026-10-03T11:50:00Z", "2026-10-03T12:10:00Z"])
      await expect(checkPrice(prediction, fetcher({ price: "100", time }), now)).rejects.toThrow(
        "stale or future",
      );
  });
  it("selects the exact last fully closed candle from unordered provider data", async () => {
    const deadline = "2026-10-03T11:57:35Z";
    const end = Date.parse("2026-10-03T11:57:00Z") / 1000;
    const f = fetcher([
      [end, 90, 130, 110, 125, 5],
      [end - 180, 90, 130, 110, 120, 5],
      [end - 60, 90, 130, 110, 99, 5],
    ]);
    const result = await checkPrice({ ...prediction, expires_at: deadline }, f, now);
    expect(result).toMatchObject({
      mode: "deadline",
      price: 99,
      targetMet: false,
      observedAt: "2026-10-03T11:57:00.000Z",
    });
    const url = new URL(f.mock.calls[0]![0] as string);
    expect(url.searchParams.get("start")).toBe("2026-10-03T11:56:00.000Z");
    expect(url.searchParams.get("end")).toBe("2026-10-03T11:57:00.000Z");
    expect(url.searchParams.get("granularity")).toBe("60");
  });
  it("does not substitute a nearby candle when the required bucket is absent", async () => {
    await expect(
      checkPrice(
        { ...prediction, expires_at: now.toISOString() },
        fetcher([[now.getTime() / 1000 - 120, 90, 110, 100, 105, 5]]),
        now,
      ),
    ).rejects.toThrow("missing");
  });
  it("rejects a candle beginning before publication", async () => {
    const f = fetcher([]);
    await expect(
      checkPrice(
        { ...prediction, created_at: "2026-10-03T11:59:30Z", expires_at: now.toISOString() },
        f,
        now,
      ),
    ).rejects.toThrow("original window");
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects inconsistent or nonpositive prices", async () => {
    await expect(
      checkPrice(prediction, fetcher({ price: "NaN", time: now.toISOString() }), now),
    ).rejects.toThrow("invalid price");
    const end = now.getTime() / 1000;
    await expect(
      checkPrice(
        { ...prediction, expires_at: now.toISOString() },
        fetcher([[end - 60, 90, 100, 95, 101]]),
        now,
      ),
    ).rejects.toThrow("inconsistent");
  });
  it("provider outages and malformed data yield errors, never outcomes", async () => {
    await expect(checkPrice(prediction, fetcher({}, 429), now)).rejects.toThrow("rate-limited");
    await expect(checkPrice(prediction, fetcher({ price: "100" }), now)).rejects.toThrow(
      "invalid quote data",
    );
    await expect(
      checkPrice(
        { ...prediction, expires_at: now.toISOString() },
        fetcher({ unexpected: true }),
        now,
      ),
    ).rejects.toThrow("invalid historical data");
  });
});
describe("Resolution validation", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("requires sufficiently detailed claims and HTTPS sources without credentials", () => {
    const claim = {
      id,
      thesisId: id,
      outcome: "correct",
      explanation: "x".repeat(40),
      evidenceUrl: "https://example.com",
    };
    expect(requestResolutionSchema.safeParse(claim).success).toBe(true);
    for (const evidenceUrl of [
      "http://example.com",
      "https://name:secret@example.com",
      "javascript:alert(1)",
    ])
      expect(requestResolutionSchema.safeParse({ ...claim, evidenceUrl }).success).toBe(false);
    expect(requestResolutionSchema.safeParse({ ...claim, explanation: "brief" }).success).toBe(
      false,
    );
  });
  it("requires original-criteria confirmation and excludes void accuracy", () => {
    const review = {
      requestId: id,
      decision: "approved",
      outcome: "correct",
      notes: "x".repeat(40),
      source: "https://example.com",
      eligible: true,
      criteriaConfirmed: true,
    };
    expect(reviewResolutionSchema.safeParse(review).success).toBe(true);
    expect(reviewResolutionSchema.safeParse({ ...review, criteriaConfirmed: false }).success).toBe(
      false,
    );
    expect(reviewResolutionSchema.safeParse({ ...review, outcome: "void" }).success).toBe(false);
    expect(reviewResolutionSchema.safeParse({ ...review, source: "" }).success).toBe(false);
    expect(
      reviewResolutionSchema.safeParse({ ...review, decision: "rejected", source: "" }).success,
    ).toBe(true);
  });
});
