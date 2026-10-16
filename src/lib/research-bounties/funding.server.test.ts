// @vitest-environment node
import type { WalletContext } from "@/lib/wallet/identity.server";
const m = vi.hoisted(() => ({
  admin: vi.fn(),
  from: vi.fn(),
  owned: vi.fn(),
  rpc: vi.fn(),
  prepare: vi.fn(),
  confirm: vi.fn(),
  build: vi.fn(),
  authorize: vi.fn(),
  snapshot: vi.fn(),
  enabled: true,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: m.admin } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: m.owned }));
vi.mock("./service.server", () => ({
  requireBountyDevnetBackend: () => {
    if (!m.enabled) throw Error("disabled");
    return m.rpc;
  },
  prepareBounty: m.prepare,
  confirmBounty: m.confirm,
}));
vi.mock("./funding-chain.server", () => ({
  buildFundingWire: m.build,
  authorizeFundingWire: m.authorize,
  fundingSnapshot: m.snapshot,
}));
import { prepareFunding, sendFunding, refreshFunding } from "./funding.server";
const context = {
  userId: "host",
  claims: { session_id: "session" },
  supabase: { from: m.from },
} as unknown as WalletContext;
const funding = {
  request_id: "request",
  host_address: "wallet",
  chain_slot: 100,
  funded_at: "2026-10-16T16:00:00Z",
};
const prepared = {
  id: "attempt",
  request_id: "request",
  status: "prepared",
  unsigned_wire: "UNSIGNED",
  blockhash: "block",
};
const submitted = {
  ...prepared,
  status: "submitted",
  signed_wire: "SIGNED",
  signature: "signature",
};
function query(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  m.enabled = true;
  m.owned.mockResolvedValue("wallet");
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : prepared));
  m.prepare.mockResolvedValue({ funding: { ...funding, funded_at: null } });
  m.snapshot.mockResolvedValue({ escrow: null, vault: null });
  m.authorize.mockResolvedValue({ wire: "SIGNED", signature: "signature" });
  m.confirm.mockRejectedValue(Error("not finalized"));
  m.admin.mockImplementation(async (_, { _action }) => ({
    data: [
      _action === "stage"
        ? submitted
        : _action === "confirm"
          ? { ...submitted, status: "confirmed" }
          : _action === "expire"
            ? { ...prepared, status: "expired" }
            : prepared,
    ],
    error: null,
  }));
  m.rpc.mockImplementation(async (method) =>
    method === "sendTransaction"
      ? "signature"
      : method === "getSignatureStatuses"
        ? { context: { slot: 101 }, value: [null] }
        : { context: { slot: 102 }, value: false },
  );
});
it("keeps all writes and wallet access off when disabled", async () => {
  m.enabled = false;
  await expect(
    prepareFunding(context, { id: "attempt", requestId: "request", revision: 1 }),
  ).rejects.toThrow("disabled");
  expect(m.admin).not.toHaveBeenCalled();
  expect(m.prepare).not.toHaveBeenCalled();
});
it("uses only session-owned frozen terms and returns an existing prepared wire", async () => {
  await prepareFunding(context, { id: "attempt", requestId: "request", revision: 3 });
  expect(m.prepare).toHaveBeenCalledWith(context, { id: "request", revision: 3 });
  expect(m.admin).toHaveBeenCalledWith(
    "research_bounty_funding_command",
    expect.objectContaining({ _user_id: "host", _session_id: "session", _payload: {} }),
  );
  expect(m.build).not.toHaveBeenCalled();
});
it("persists the exact authorized signed bytes before any broadcast", async () => {
  await sendFunding(context, "attempt", "SIGNED");
  expect(m.authorize).toHaveBeenCalledWith(prepared, "wallet", "SIGNED");
  const stage = m.admin.mock.calls.findIndex((c) => c[1]._action === "stage");
  expect(m.admin.mock.invocationCallOrder[stage]).toBeLessThan(m.rpc.mock.invocationCallOrder[0]!);
  expect(m.rpc).toHaveBeenCalledWith("sendTransaction", [
    "SIGNED",
    expect.objectContaining({ maxRetries: 0, skipPreflight: false }),
  ]);
});
it("never broadcasts if saving signed bytes fails", async () => {
  m.admin.mockResolvedValue({ data: null, error: { message: "no" } });
  await expect(sendFunding(context, "attempt", "SIGNED")).rejects.toThrow("save funding");
  expect(m.rpc).not.toHaveBeenCalled();
});
it("rejects altered signatures and wrong host wallets", async () => {
  m.authorize.mockRejectedValue(Error("invalid signature"));
  await expect(sendFunding(context, "attempt", "ALTERED")).rejects.toThrow("invalid");
  expect(m.admin).not.toHaveBeenCalled();
  m.owned.mockResolvedValue("other");
  await expect(sendFunding(context, "attempt", "SIGNED")).rejects.toThrow("original host");
  expect(m.rpc).not.toHaveBeenCalled();
});
it("retries only the saved wire and recovers receipts without rebroadcast", async () => {
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : submitted));
  await sendFunding(context, "attempt");
  expect(m.authorize).not.toHaveBeenCalled();
  expect(m.rpc).toHaveBeenCalledWith("sendTransaction", ["SIGNED", expect.anything()]);
  m.rpc.mockClear();
  m.confirm.mockResolvedValue({ funding });
  const r = await sendFunding(context, "attempt");
  expect(r.status).toBe("confirmed");
  expect(m.rpc).not.toHaveBeenCalled();
});
it("never releases an uncertain deposit when escrow already exists", async () => {
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : submitted));
  m.snapshot.mockResolvedValue({ escrow: {}, vault: {} });
  await expect(sendFunding(context, "attempt")).rejects.toThrow("Escrow exists");
  expect(m.rpc).not.toHaveBeenCalled();
  await expect(refreshFunding(context, "attempt")).rejects.toThrow("Escrow already exists");
  expect(m.admin).not.toHaveBeenCalled();
});
it("releases expiry only after a finalized absent escrow at the expiration slot", async () => {
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : submitted));
  const r = await refreshFunding(context, "attempt");
  expect(r.status).toBe("expired");
  expect(m.snapshot).toHaveBeenLastCalledWith(m.rpc, funding, 102);
});
it("retains pending transactions while the signature or blockhash is still live", async () => {
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : submitted));
  m.rpc.mockResolvedValue({
    context: { slot: 101 },
    value: [{ err: null, confirmationStatus: "confirmed" }],
  });
  expect((await refreshFunding(context, "attempt")).status).toBe("submitted");
  expect(m.admin).not.toHaveBeenCalled();
});
it("a successful finalized receipt must pass existing funding verification", async () => {
  m.from.mockImplementation((t) => query(t === "research_bounty_funding" ? funding : submitted));
  m.rpc.mockResolvedValue({
    context: { slot: 101 },
    value: [{ err: null, confirmationStatus: "finalized" }],
  });
  await expect(refreshFunding(context, "attempt")).rejects.toThrow("not finalized");
  expect(m.admin).not.toHaveBeenCalled();
  m.confirm.mockResolvedValue({ funding });
  expect((await refreshFunding(context, "attempt")).status).toBe("confirmed");
});
