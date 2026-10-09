// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createContractChartFallback } from "./contract-chart.server";
const history = {
  points: [
    { time: 1, price: 1 },
    { time: 2, price: 2 },
  ],
  source: "GeckoTerminal" as const,
  retrievedAt: new Date().toISOString(),
  stale: false,
};
const ref = { network: "solana" as const, address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" };
it("keeps successful existing charts without calling metadata or another provider", async () => {
  const metadata = vi.fn(),
    backup = vi.fn();
  expect(
    await createContractChartFallback(async () => history, metadata, backup)("cmc-29210", 1),
  ).toEqual(history);
  expect(metadata).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
});
it("uses the exact contract and requested timeframe after historical provider failure", async () => {
  const metadata = vi.fn(async () => ref),
    backup = vi.fn(async () => history);
  expect(
    await createContractChartFallback(
      async () => {
        throw new Error("plan");
      },
      metadata,
      backup,
    )("cmc-29210", 7),
  ).toEqual(history);
  expect(metadata).toHaveBeenCalledWith("cmc-29210");
  expect(backup).toHaveBeenCalledWith(ref, 7);
});
it("fails honestly when exact metadata or pool history is unavailable", async () => {
  const backup = vi.fn();
  await expect(
    createContractChartFallback(
      async () => {
        throw new Error("plan");
      },
      async () => {
        throw new Error("secret");
      },
      backup,
    )("cmc-29210", 1),
  ).rejects.toThrow("Historical prices are unavailable");
  expect(backup).not.toHaveBeenCalled();
});
it("does not reinterpret a CoinGecko ID as a CoinMarketCap ID", async () => {
  const metadata = vi.fn(),
    backup = vi.fn();
  await expect(
    createContractChartFallback(
      async () => {
        throw new Error("offline");
      },
      metadata,
      backup,
    )("jupiter", 1),
  ).rejects.toThrow("offline");
  expect(metadata).not.toHaveBeenCalled();
});
