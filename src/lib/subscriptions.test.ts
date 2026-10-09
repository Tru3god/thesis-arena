import { describe, it, expect } from "vitest";
import { subscriptionAmount } from "./subscriptions.functions";
describe("monthly USDC prices", () => {
  it("uses integer amounts compatible with an exact 90/10 split", () => {
    expect(subscriptionAmount("0.10")).toBe("100000");
    expect(subscriptionAmount("10000")).toBe("10000000000");
    expect(subscriptionAmount("5.12345")).toBe("5123450");
  });
  it.each(["0", "0.09", "10000.1", "1.000001", "-5", "abc", "1e3"])(
    "rejects invalid price %s",
    (price) => expect(() => subscriptionAmount(price)).toThrow(),
  );
});
