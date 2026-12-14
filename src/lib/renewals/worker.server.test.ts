// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import {
  runRenewalWorker,
  authorizedRenewalJob,
  handleRenewalJob,
  type RenewalDependencies,
} from "./worker.server";
const verifyProof = vi.hoisted(() => vi.fn());
vi.mock("./chain.server", () => ({
  buildRenewalTransaction: vi.fn(),
  verifyRenewalTransaction: verifyProof,
}));
const w = {
  subscriber_id: crypto.randomUUID(),
  agreement: {
    id: crypto.randomUUID(),
    subscription_id: crypto.randomUUID(),
    amount_atomic: "1000000",
    fee_policy: "usdc-1pct-cap-0.10-v1",
    status: "disabled",
    consent_state: "authorized",
    payer_address: "payer",
    creator_address: "creator",
    treasury_address: "treasury",
    billing_owner_id: "billing",
    policy_owner_id: "policy-owner",
    provider_wallet_id: "wallet",
    provider_signer_id: "signer",
    provider_policy_id: "policy",
  },
  attempt: {
    id: crypto.randomUUID(),
    lease_token: crypto.randomUUID(),
    status: "reserved",
    signature: null,
    unsigned_transaction: null,
    message_digest: null,
    prepared_slot: null,
  },
};
let d: RenewalDependencies;
let queue: { enabled: boolean; pending: unknown[]; revocations: unknown[] };
beforeEach(() => {
  vi.clearAllMocks();
  queue = { enabled: true, pending: [], revocations: [] };
  d = {
    rpc: vi.fn(async (name) =>
      name === "subscription_renewal_work"
        ? queue
        : name === "claim_subscription_renewal"
          ? w
          : name === "arm_subscription_renewal"
            ? true
            : null,
    ),
    verify: vi.fn().mockResolvedValue(undefined),
    build: vi.fn().mockResolvedValue({ transaction: "bytes", digest: "digest", preparedSlot: 100 }),
    submit: vi.fn().mockResolvedValue("signature"),
    lookup: vi.fn().mockResolvedValue(null),
    proof: vi.fn().mockResolvedValue(null),
    revoke: vi.fn().mockResolvedValue(undefined),
    enabled: () => true,
  };
  verifyProof.mockReturnValue("confirmed");
});
it("persists submission before the single provider call and records signature before verification", async () => {
  const calls: string[] = [];
  const original = d.rpc;
  d.rpc = vi.fn(async (n, a) => {
    calls.push(n);
    return original(n, a);
  });
  d.submit = vi.fn(async () => {
    calls.push("provider");
    return "signature";
  });
  const report = await runRenewalWorker(d);
  expect(calls.indexOf("arm_subscription_renewal")).toBeLessThan(calls.indexOf("provider"));
  expect(calls.indexOf("record_subscription_renewal_signature")).toBeGreaterThan(
    calls.indexOf("provider"),
  );
  expect(d.submit).toHaveBeenCalledTimes(1);
  expect(report.pending).toBe(1);
});
it("keeps a timeout uncertain and never generates another payment for that submission", async () => {
  d.submit = vi.fn().mockRejectedValue(new Error("provider response lost"));
  await runRenewalWorker(d);
  expect(d.rpc).not.toHaveBeenCalledWith("defer_subscription_renewal", expect.anything());
  queue.pending = [
    {
      ...w,
      attempt: {
        ...w.attempt,
        status: "uncertain",
        unsigned_transaction: "bytes",
        message_digest: "digest",
        prepared_slot: 100,
      },
    },
  ];
  const orig = d.rpc;
  d.rpc = vi.fn(async (n, a) => (n === "claim_subscription_renewal" ? null : orig(n, a)));
  await runRenewalWorker(d);
  expect(d.submit).toHaveBeenCalledTimes(1);
  expect(d.lookup).toHaveBeenCalledTimes(1);
  expect(d.rpc).not.toHaveBeenCalledWith("settle_subscription_renewal", expect.anything());
});
it("reconciles canceled/disabled subscriptions when new charging is off", async () => {
  d.enabled = () => false;
  queue.pending = [
    {
      ...w,
      agreement: { ...w.agreement, status: "revoked" },
      attempt: {
        ...w.attempt,
        status: "submitted",
        signature: "signature",
        unsigned_transaction: "bytes",
        message_digest: "digest",
        prepared_slot: 100,
      },
    },
  ];
  d.proof = vi.fn().mockResolvedValue({
    meta: { err: null, fee: 5000 },
    slot: 101,
    transaction: ["signed", "base64"],
  });
  const report = await runRenewalWorker(d);
  expect(report.confirmed).toBe(1);
  expect(d.rpc).toHaveBeenCalledWith(
    "settle_subscription_renewal",
    expect.objectContaining({ _slot: 101 }),
  );
  expect(d.submit).not.toHaveBeenCalled();
});
it.each(["database", "environment", "cancellation", "preflight"])(
  "does not sign when %s blocks it",
  async (kind) => {
    if (kind === "database") queue.enabled = false;
    if (kind === "environment") d.enabled = () => false;
    if (kind === "cancellation") {
      const orig = d.rpc;
      d.rpc = vi.fn(async (n, a) => (n === "arm_subscription_renewal" ? false : orig(n, a)));
    }
    if (kind === "preflight") d.build = vi.fn().mockRejectedValue(new Error("Insufficient funds"));
    await runRenewalWorker(d);
    expect(d.submit).not.toHaveBeenCalled();
  },
);
it("revokes only queued per-subscription permission even when charges are off", async () => {
  d.enabled = () => false;
  queue.revocations = [{ ...w.agreement, status: "revocation_pending" }];
  await runRenewalWorker(d);
  expect(d.revoke).toHaveBeenCalledWith(expect.objectContaining({ provider_signer_id: "signer" }));
  expect(d.rpc).toHaveBeenCalledWith("worker_mark_subscription_renewal_revoked", {
    _id: w.agreement.id,
    _signer: "signer",
  });
});
it("rejects missing/wrong/short job secrets without database or provider work", async () => {
  const secret = "a".repeat(40);
  expect(authorizedRenewalJob(new Request("https://thesis.test"), secret)).toBe(false);
  expect(
    authorizedRenewalJob(
      new Request("https://thesis.test", { headers: { Authorization: `Bearer ${secret}` } }),
      secret,
    ),
  ).toBe(true);
  expect(
    authorizedRenewalJob(
      new Request("https://thesis.test", { headers: { Authorization: `Bearer ${secret}bad` } }),
      secret,
    ),
  ).toBe(false);
  expect(authorizedRenewalJob(new Request("https://thesis.test"), "short")).toBe(false);
  vi.stubEnv("THESIS_RENEWAL_JOB_SECRET", secret);
  const response = await handleRenewalJob(new Request("https://thesis.test", { method: "POST" }));
  expect(response.status).toBe(401);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

it("never signs a fresh charge using a legacy fee permission", async () => {
  const original = d.rpc;
  d.rpc = vi.fn(async (name, args) =>
    name === "claim_subscription_renewal"
      ? { ...w, agreement: { ...w.agreement, fee_policy: "legacy-10pct" } }
      : original(name, args),
  );
  const report = await runRenewalWorker(d);
  expect(report.deferred).toBe(1);
  expect(d.build).not.toHaveBeenCalled();
  expect(d.submit).not.toHaveBeenCalled();
});
