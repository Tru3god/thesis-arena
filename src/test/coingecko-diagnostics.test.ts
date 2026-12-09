// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  prepareCgReference,
  readCgCandles,
} from "../../supabase/functions/automatic-settlement/coingecko";

const reference = {
  provider: "coingecko",
  version: 2,
  confirmationDelaySeconds: 172800,
  kind: "coin",
  coinId: "private-research-token",
  intervalSeconds: 3600,
} as const;
const start = Date.parse("2026-12-01T00:00:00Z") / 1000;
const config = { proKey: "secret-analyst-key" };
const unavailable = "CoinGecko Analyst verification unavailable; retry later";

afterEach(() => vi.restoreAllMocks());

describe("safe CoinGecko request diagnostics", () => {
  it.each([400, 401, 403, 429, 500, 503])(
    "logs HTTP %s without reading or exposing the provider error body",
    async (status) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const response = new Response(`private upstream body ${config.proKey}`, { status });
      const json = vi.spyOn(response, "json");
      const text = vi.spyOn(response, "text");
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
      await expect(readCgCandles(reference, start, start + 3600, config, fetcher)).rejects.toThrow(
        unavailable,
      );
      expect(warn).toHaveBeenCalledExactlyOnceWith("coingecko_verification_failed", {
        provider: "coingecko",
        endpoint: "coin_ohlc_range",
        status,
        failure: "http_error",
        elapsedMs: expect.any(Number),
      });
      expect(json).not.toHaveBeenCalled();
      expect(text).not.toHaveBeenCalled();
      const logs = JSON.stringify(warn.mock.calls);
      for (const secret of [config.proKey, reference.coinId, "private upstream body", "https:"])
        expect(logs).not.toContain(secret);
    },
  );

  it.each([
    [new DOMException("secret URL and private request", "TimeoutError"), "timeout"],
    [new DOMException("secret URL and private request", "AbortError"), "timeout"],
    [new TypeError("secret URL and private request"), "network_error"],
  ])("categorizes thrown request failures without logging exceptions", async (error, failure) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(error);
    await expect(readCgCandles(reference, start, start + 3600, config, fetcher)).rejects.toThrow(
      unavailable,
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith("coingecko_verification_failed", {
      provider: "coingecko",
      endpoint: "coin_ohlc_range",
      status: null,
      failure,
      elapsedMs: expect.any(Number),
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(error.message);
  });

  it("distinguishes an HTTP 200 with invalid JSON from a connection failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      readCgCandles(reference, start, start + 3600, config, async () => new Response("private")),
    ).rejects.toThrow(unavailable);
    expect(warn).toHaveBeenCalledWith(
      "coingecko_verification_failed",
      expect.objectContaining({ status: 200, failure: "invalid_json" }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
  });

  it("uses an endpoint category without exposing the on-chain token address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const token = "So11111111111111111111111111111111111111112";
    await expect(
      prepareCgReference(
        { network: "solana", token },
        config,
        async () => new Response("private", { status: 403 }),
      ),
    ).rejects.toThrow(unavailable);
    expect(warn).toHaveBeenCalledWith(
      "coingecko_verification_failed",
      expect.objectContaining({ endpoint: "token_pools", status: 403 }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
  });

  it("does not add warnings or change candles on a successful request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const close = start + 3600;
    const result = await readCgCandles(reference, start, close, config, async () =>
      Response.json([[close * 1000, 90, 110, 80, 100]]),
    );
    expect(result.candles).toEqual([[close, 90, 110, 80, 100]]);
    expect(warn).not.toHaveBeenCalled();
  });
});
