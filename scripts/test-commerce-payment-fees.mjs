import assert from "node:assert/strict";
import test from "node:test";
import { commercePaymentSplit, commerceBountySplits } from "../src/lib/payment-fees.ts";

test("tips, purchases and each paid subscription period use exact capped USDC fees", () => {
  for (const [gross, fee] of [
    ["1", "0"],
    ["99", "0"],
    ["100", "1"],
    ["100000", "1000"],
    ["1000000", "10000"],
    ["5000000", "50000"],
    ["9999999", "99999"],
    ["10000000", "100000"],
    ["10000001", "100000"],
    ["10000000000", "100000"],
    ["9007199254740991", "100000"],
  ]) {
    const split = commercePaymentSplit(gross);
    assert.equal(split.platformAtomic, fee);
    assert.equal(BigInt(split.creatorAtomic) + BigInt(split.platformAtomic), BigInt(gross));
    assert.equal(split.feePolicy, "usdc-1pct-cap-0.10-v1");
  }
});
test("reject malformed/unsupported input instead of silently rounding", () => {
  for (const gross of ["0", "01", "1.0", "1e6", "-1", "+1", " 1", "9007199254740992", ""])
    assert.throws(() => commercePaymentSplit(gross));
  for (const slots of [[], Array(51).fill("1000000"), ["0"], ["999999"], ["1000000000001"]])
    assert.throws(() => commerceBountySplits(slots));
});
test("one cap is shared across 1–50 winners with exact conservation and refund safety", () => {
  for (const total of [1000000n, 9999999n, 10000000n, 100000003n, 1000000000000n]) {
    for (let count = 1n; count <= 50n; count++) {
      const gross = Array.from({ length: Number(count) }, (_, i) =>
        (total / count + (BigInt(i) < total % count ? 1n : 0n)).toString(),
      );
      const splits = commerceBountySplits(gross);
      const fees = splits.reduce((sum, s) => sum + BigInt(s.platformAtomic), 0n);
      assert(fees <= 100000n && fees <= total / 100n);
      let paid = 0n,
        refund = 0n,
        collected = 0n;
      for (const [i, s] of splits.entries()) {
        if (i % 2 === 0) {
          paid += BigInt(s.creatorAtomic);
          collected += BigInt(s.platformAtomic);
        } else refund += BigInt(s.grossAtomic);
      }
      assert.equal(paid + collected + refund, total);
      assert(collected <= fees);
      const reverse = commerceBountySplits([...gross].reverse()).reverse();
      assert.deepEqual(splits, reverse);
    }
  }
});
test("unawarded cap shares stay refundable rather than being redistributed", () => {
  const [paid, unused] = commerceBountySplits(["50000000", "50000000"]);
  assert.equal(paid.platformAtomic, "50000");
  assert.equal(paid.creatorAtomic, "49950000");
  assert.equal(unused.grossAtomic, "50000000");
});
