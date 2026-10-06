import { expect, it } from "vitest";
import { recentEmailVerification } from "./reauth";
const now = 1800000000000;
const request = now - 30000;
const claims = (method: string, timestamp: number) => ({ amr: [{ method, timestamp }] });
it("accepts recent verified email authentication and preserves its expiry", () => {
  for (const method of ["otp", "magiclink"])
    expect(recentEmailVerification(claims(method, (now - 10000) / 1000), request, now)).toBe(
      now + 110000,
    );
});
it("rejects existing, expired, future and non-email authentication", () => {
  for (const c of [
    claims("otp", (request - 1000) / 1000),
    claims("otp", (now - 120000) / 1000),
    claims("otp", (now + 1000) / 1000),
    claims("password", now / 1000),
    claims("oauth", now / 1000),
    {},
    { amr: "otp" },
  ])
    expect(() => recentEmailVerification(c, request, now)).toThrow();
});
it("rejects malformed, future and expired requests", () => {
  for (const at of [NaN, now + 1, now - 3600001])
    expect(() => recentEmailVerification(claims("otp", now / 1000), at, now)).toThrow();
});
