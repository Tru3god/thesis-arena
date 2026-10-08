// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const key = vi.hoisted(() => vi.fn());
vi.mock("./history-env.server", () => ({ historyApiKey: key }));
import { indexedTransactions } from "./history-provider.server";
const fetchMock = vi.fn();
const owner = "0x" + "a".repeat(40);
const row = {
  hash: "0x" + "1".repeat(64),
  from: owner,
  confirmations: "5",
  timeStamp: "100",
  isError: "0",
};
const ok = () => new Response(JSON.stringify({ status: "1", result: [row] }));
beforeEach(() => {
  key.mockReturnValue("test-secret");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
it("uses successful Etherscan results without a fallback", async () => {
  fetchMock.mockResolvedValueOnce(ok());
  expect(await indexedTransactions("base", owner, "txlist")).toEqual([row]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("falls back for plan restrictions without forwarding the API key", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ status: "0", result: "Free API access is not supported for this chain" }),
    ),
  );
  fetchMock.mockResolvedValueOnce(ok());
  expect(await indexedTransactions("base", owner, "tokentx")).toEqual([row]);
  const url = fetchMock.mock.calls[1]![0] as URL;
  expect(url.origin).toBe("https://base.blockscout.com");
  expect(url.searchParams.get("action")).toBe("tokentx");
  expect(url.searchParams.has("apikey")).toBe(false);
  expect(String(url)).not.toContain("test-secret");
});
it("supports Base without an Etherscan key", async () => {
  key.mockReturnValue(undefined);
  fetchMock.mockResolvedValueOnce(ok());
  await indexedTransactions("base", owner, "txlist");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0]![0])).toContain("base.blockscout.com");
});
it("falls back after a primary timeout", async () => {
  fetchMock.mockRejectedValueOnce(new Error("timeout test-secret")).mockResolvedValueOnce(ok());
  expect(await indexedTransactions("base", owner, "txlist")).toEqual([row]);
});
it("accepts an explicitly empty history without a fallback", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ status: "0", message: "No transactions found", result: [] })),
  );
  expect(await indexedTransactions("base", owner, "txlist")).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("reports both failures safely instead of inventing empty history", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ status: "0", result: "Invalid API Key test-secret" })),
  );
  fetchMock.mockResolvedValueOnce(new Response("challenge", { status: 403 }));
  await expect(indexedTransactions("base", owner, "txlist")).rejects.toThrow(
    "Etherscan rejected the history API key. Check the server configuration. Blockscout transaction history is temporarily unavailable.",
  );
});
it("reports rate limiting on networks without a fallback", async () => {
  fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }));
  await expect(indexedTransactions("ethereum", owner, "txlist")).rejects.toThrow(
    "rate limit reached",
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("rejects malformed rows and sanitizes unexpected provider errors", async () => {
  key.mockReturnValue(undefined);
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ status: "1", result: [{ hash: "bad" }] })),
  );
  await expect(indexedTransactions("base", owner, "txlist")).rejects.toThrow(
    "Blockscout transaction history is temporarily unavailable",
  );
});
