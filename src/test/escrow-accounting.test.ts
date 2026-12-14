import { describe, expect, it } from "vitest";
import { splitResearchPayment } from "../lib/escrow-accounting";
describe("escrow allocation", () => {
  it("splits a 10 USDC payment exactly", () => {
    expect(splitResearchPayment("10000000")).toEqual({
      grossAtomic: "10000000",
      creatorAtomic: "9900000",
      platformAtomic: "100000",
      platformFeeBps: 100,
      platformFeeCapAtomic: "100000",
      feePolicy: "usdc-1pct-cap-0.10-v1",
    });
  });
  it("allocates indivisible dust to the creator without losing atomic units", () => {
    for (const amount of ["1", "9", "11", "99999999999999", "9007199254740991"]) {
      const split = splitResearchPayment(amount);
      expect(BigInt(split.creatorAtomic) + BigInt(split.platformAtomic)).toBe(BigInt(amount));
      expect(BigInt(split.platformAtomic)).toBe(
        BigInt(amount) / 100n < 100000n ? BigInt(amount) / 100n : 100000n,
      );
    }
  });
  it("rejects floats, exponents, signs, whitespace, zero and overflow", () => {
    for (const invalid of ["0", "01", "-1", "+1", "1.1", "1e6", " 1", "", "9007199254740992"])
      expect(() => splitResearchPayment(invalid)).toThrow();
  });
});
