import { expect, it } from "vitest";
import { atomicAmount, displayAmount, NETWORKS, network } from "./networks";
it("keeps EVM and Solana families separate and mainnet IDs exact", () => {
  expect(NETWORKS.solana.family).toBe("solana");
  expect([
    NETWORKS.ethereum.chainId,
    NETWORKS.base.chainId,
    NETWORKS.bnb.chainId,
    NETWORKS.polygon.chainId,
  ]).toEqual([1, 8453, 56, 137]);
  expect(() => network("constructor")).toThrow();
  expect(() => network("devnet")).toThrow();
});
it("preserves sub-unit amounts without floating-point rounding", () => {
  expect(atomicAmount("0.000000001", 9)).toBe(1n);
  expect(atomicAmount("1.000000000000000001", 18)).toBe(1000000000000000001n);
  expect(displayAmount("1000000000000000001", 18)).toBe("1.000000000000000001");
});
it("rejects ambiguous, negative, exponent, oversized and zero amounts", () => {
  for (const v of ["0", "-1", "1e3", "01", "0.0000000001", "NaN", "Infinity", "9".repeat(81)])
    expect(() => atomicAmount(v, 9)).toThrow();
  expect(atomicAmount("1", 0)).toBe(1n);
});
