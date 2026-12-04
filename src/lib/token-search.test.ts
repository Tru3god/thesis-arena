// @vitest-environment node
import { expect, it, vi } from "vitest";
import { searchTokenDirectory } from "./token-search.server";
const mint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const token = {
  id: `solana:${mint}`,
  name: "Jupiter",
  symbol: "JUP",
  source: "DexScreener",
  onchain: { network: "solana" as const, address: mint },
};
it("keeps regular directory ranking and does not call backup on success", async () => {
  const backup = vi.fn();
  const result = await searchTokenDirectory(
    "jup",
    async () => [
      { id: "jupiter", name: "Jupiter", symbol: "jup" },
      { id: "jupiter-extra", name: "Jupiter extra", symbol: "other" },
    ],
    backup,
  );
  expect(result.source).toBe("CoinGecko");
  expect(result.tokens[0]?.id).toBe("jupiter");
  expect(backup).not.toHaveBeenCalled();
});
it("uses existing on-chain identities after directory failure", async () => {
  const backup = vi.fn(async () => [token]);
  const result = await searchTokenDirectory(
    "JUP",
    async () => {
      throw new Error("offline");
    },
    backup,
  );
  expect(result).toEqual({ tokens: [token], hasMore: false, source: "DexScreener" });
  expect(backup).toHaveBeenCalledWith("JUP");
});
it("preserves case-sensitive Solana addresses", async () => {
  const backup = vi.fn(async () => [token]);
  await searchTokenDirectory(
    mint,
    async () => {
      throw new Error("offline");
    },
    backup,
  );
  expect(backup).toHaveBeenCalledWith(mint);
});
it("does not turn both provider failures into an empty result", async () => {
  await expect(
    searchTokenDirectory(
      "jup",
      async () => {
        throw new Error("secret");
      },
      async () => {
        throw new Error("secret");
      },
    ),
  ).rejects.toThrow("temporarily unavailable from both providers");
});
it("bounds fallback results and indicates the search should be refined", async () => {
  const result = await searchTokenDirectory(
    "jup",
    async () => {
      throw new Error("offline");
    },
    async () => Array(25).fill(token),
  );
  expect(result.tokens).toHaveLength(20);
  expect(result.hasMore).toBe(true);
});

it("preserves CoinGecko attribution for onchain discovery after directory failure", async () => {
  const result = await searchTokenDirectory(
    "JUP",
    async () => {
      throw new Error("offline");
    },
    async () => [{ ...token, source: "CoinGecko" }],
  );
  expect(result.source).toBe("CoinGecko");
});
