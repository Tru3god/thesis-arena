import { describe, expect, it } from "vitest";
import {
  readTokenPrefill,
  tokenPrefillSearch,
  validateTokenPrefillSearch,
} from "./thesis-token-prefill";

describe("token editor navigation", () => {
  it("preserves directory identity without copying quotes", () => {
    const token = {
      id: "cmc-123",
      name: "Example",
      symbol: "EX",
      directorySource: "CoinMarketCap" as const,
      price: 9,
    };
    expect(readTokenPrefill(tokenPrefillSearch(token).token)).toEqual({
      id: token.id,
      name: token.name,
      symbol: token.symbol,
      directorySource: token.directorySource,
    });
  });
  it("preserves the exact Solana mint and chain", () => {
    const address = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const token = {
      id: `solana:${address}`,
      name: "Jupiter",
      symbol: "JUP",
      onchain: { network: "solana" as const, address },
    };
    expect(readTokenPrefill(tokenPrefillSearch(token).token)).toEqual(token);
  });
  it("ignores malformed, oversized and mismatched navigation identities", () => {
    for (const value of [
      undefined,
      "{",
      "x".repeat(1001),
      JSON.stringify({ id: "https://evil.test", name: "Fake", symbol: "F" }),
      JSON.stringify({
        id: "bitcoin",
        name: "Fake",
        symbol: "F",
        onchain: { network: "solana", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
      }),
    ])
      expect(validateTokenPrefillSearch({ token: value })).toEqual({});
  });
});
