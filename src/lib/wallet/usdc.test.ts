import { expect, it } from "vitest";
import { USDC, isNativeUsdc } from "./usdc";
it("recognizes Circle mainnet Solana USDC only by exact mint and decimals", () => {
  expect(isNativeUsdc("solana", { id: "account", source: USDC.solana!, decimals: 6 })).toBe(true);
  expect(
    isNativeUsdc("solana", { id: "account", source: USDC.solana!.toLowerCase(), decimals: 6 }),
  ).toBe(false);
  expect(isNativeUsdc("solana", { id: "USDC", source: "fake-mint", decimals: 6 })).toBe(false);
  expect(isNativeUsdc("solana", { id: "account", source: USDC.solana!, decimals: 9 })).toBe(false);
});
it("keeps chain-specific contracts separate from bridged tokens", () => {
  expect(isNativeUsdc("base", { id: USDC.base!.toUpperCase(), decimals: 6 })).toBe(true);
  expect(isNativeUsdc("ethereum", { id: USDC.base!, decimals: 6 })).toBe(false);
  expect(isNativeUsdc("bnb", { id: USDC.base!, decimals: 6 })).toBe(false);
});
