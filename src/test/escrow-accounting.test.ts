import { describe, expect, it } from "vitest";
import { splitResearchPayment } from "../lib/escrow-accounting";
describe("escrow allocation", () => {
  it("splits a 10 USDC payment exactly", () => {
    expect(splitResearchPayment("10000000")).toEqual({
      grossAtomic: "10000000",
      creatorAtomic: "9000000",
      platformAtomic: "1000000",
      platformFeeBps: 1000,
    });
  });
  it("allocates indivisible dust to the creator without losing atomic units", () => {
    for (const amount of ["1", "9", "11", "99999999999999", "9007199254740991"]) {
      const split = splitResearchPayment(amount);
      expect(BigInt(split.creatorAtomic) + BigInt(split.platformAtomic)).toBe(BigInt(amount));
      expect(BigInt(split.platformAtomic)).toBe(BigInt(amount) / 10n);
    }
  });
  it("rejects floats, exponents, signs, whitespace, zero and overflow", () => {
    for (const invalid of ["0", "01", "-1", "+1", "1.1", "1e6", " 1", "", "9007199254740992"])
      expect(() => splitResearchPayment(invalid)).toThrow();
  });
});
