import { checkedFundingStatus } from "./research-funding-status";
it("accepts a complete empty owner status instead of inventing a funding record", () => {
  expect(
    checkedFundingStatus({ enabled: false, funding: null, transaction: null }, "host", "request"),
  ).toEqual({ enabled: false, funding: null, transaction: null });
});
it.each([
  undefined,
  null,
  {},
  { enabled: true },
  { enabled: "true", funding: null, transaction: null },
  { enabled: true, funding: {}, transaction: null },
])("rejects incomplete transport responses", (value) => {
  expect(() => checkedFundingStatus(value, "host", "request")).toThrow("did not load completely");
});
it("rejects otherwise well-formed data belonging to another account or request", () => {
  const f = {
    request_id: "request",
    user_id: "other",
    host_address: "wallet",
    gross_slots: [2000000],
    manifest: "{}",
    deadline: "date",
    review_until: "date",
    settle_after: "date",
    funded_at: null,
    funding_signature: null,
  };
  expect(() =>
    checkedFundingStatus({ enabled: true, funding: f, transaction: null }, "host", "request"),
  ).toThrow("did not match");
});
