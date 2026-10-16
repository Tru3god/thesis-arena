// @vitest-environment node
import type { WalletContext } from "@/lib/wallet/identity.server";
const m = vi.hoisted(() => ({
  admin: vi.fn(),
  publicFrom: vi.fn(),
  userFrom: vi.fn(),
  owned: vi.fn(),
  rpc: vi.fn(),
  fund: vi.fn(),
  prepareWire: vi.fn(),
  authorize: vi.fn(),
  verify: vi.fn(),
  gateway: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: m.create }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: m.admin } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: m.owned }));
vi.mock("./chain.server", () => ({ bountyRpc: () => m.rpc, verifyBountyFunding: m.fund }));
vi.mock("./submission-chain.server", () => ({
  prepareSubmissionWire: m.prepareWire,
  authorizeSubmissionWire: m.authorize,
  verifySubmissionReceipt: m.verify,
  gatewaySigner: m.gateway,
}));
import { prepareSubmission, sendSubmission, refreshSubmission } from "./submissions.server";
const context = {
  userId: "researcher",
  claims: { session_id: "session" },
  supabase: { from: m.userFrom },
} as unknown as WalletContext;
const input = {
  id: "submission",
  requestId: "request",
  title: "Report",
  content: "Research",
  evidenceUrl: null,
};
const funding = {
  request_id: "request",
  user_id: "host",
  funded_at: new Date().toISOString(),
  funding_signature: "deposit",
  host_address: "host-wallet",
  gateway_address: "gateway",
  deadline: new Date(Date.now() + 3600000).toISOString(),
  chain_state: { remaining: "1000000", slots: [{ state: 0 }] },
  research_request_drafts: { title: "Bounty" },
  profiles: { username: "host" },
};
function query(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("THESIS_BOUNTY_DEVNET_SUBMISSIONS_ENABLED", "true");
  vi.stubEnv("THESIS_BOUNTY_DEVNET_RPC_URL", "https://example.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  m.create.mockReturnValue({ from: m.publicFrom });
  m.publicFrom.mockReturnValue(query(funding));
  m.owned.mockResolvedValue("researcher-wallet");
  m.fund.mockResolvedValue({ slot: 100, state: { disputed: false, cancelled: false } });
});
afterEach(() => vi.unstubAllEnvs());
it("does not inspect wallets, sign or write when the submission gate is off", async () => {
  vi.stubEnv("THESIS_BOUNTY_DEVNET_SUBMISSIONS_ENABLED", "false");
  await expect(prepareSubmission(context, input)).rejects.toThrow("not enabled");
  expect(m.owned).not.toHaveBeenCalled();
  expect(m.admin).not.toHaveBeenCalled();
});
it("rejects the bounty host and closed or disputed funding before preparing content", async () => {
  m.owned.mockResolvedValue("host-wallet");
  await expect(prepareSubmission(context, input)).rejects.toThrow("own");
  expect(m.admin).not.toHaveBeenCalled();
  m.owned.mockResolvedValue("researcher-wallet");
  m.fund.mockResolvedValue({ slot: 100, state: { disputed: true } });
  await expect(prepareSubmission(context, input)).rejects.toThrow("closed");
  expect(m.admin).not.toHaveBeenCalled();
});
it("checks eligibility configuration before storing a content version", async () => {
  m.gateway.mockRejectedValue(new Error("Not configured"));
  await expect(prepareSubmission(context, input)).rejects.toThrow("Not configured");
  expect(m.admin).not.toHaveBeenCalled();
});
it("never accepts another wallet submission for signing", async () => {
  m.userFrom.mockReturnValue(query({ researcher_address: "other-wallet" }));
  await expect(sendSubmission(context, "submission", "wire")).rejects.toThrow("not found");
  expect(m.authorize).not.toHaveBeenCalled();
});
it("durably stages exact signed bytes before broadcast and preserves its signature", async () => {
  const row = {
    id: "submission",
    request_id: "request",
    researcher_address: "researcher-wallet",
    status: "prepared",
    unsigned_wire: "UNSIGNED",
  };
  m.userFrom.mockReturnValue(query(row));
  m.authorize.mockResolvedValue({ wire: "SIGNED", signature: "signature" });
  const order: string[] = [];
  m.admin.mockImplementation(async (_name, args) => {
    order.push(args._action);
    return {
      data: [{ ...row, status: "submitted", signed_wire: "SIGNED", signature: "signature" }],
      error: null,
    };
  });
  m.verify.mockRejectedValue(new Error("not yet finalized"));
  m.rpc.mockImplementation(async (method) => {
    order.push(method);
    return "signature";
  });
  const result = await sendSubmission(context, "submission", "USER-SIGNED");
  expect(order).toEqual(["stage", "sendTransaction"]);
  expect(result.signature).toBe("signature");
  expect(m.authorize).toHaveBeenCalledWith(row, "USER-SIGNED", "gateway");
});
it("recovers a finalized receipt without broadcasting again", async () => {
  const row = {
    id: "submission",
    request_id: "request",
    researcher_address: "researcher-wallet",
    status: "submitted",
    signature: "original",
    signed_wire: "SIGNED",
  };
  m.userFrom.mockReturnValue(query(row));
  m.verify.mockResolvedValue({
    slot: 101,
    confirmedAt: new Date().toISOString(),
    signature: "original",
  });
  m.admin.mockResolvedValue({ data: [{ ...row, status: "confirmed" }], error: null });
  expect((await sendSubmission(context, "submission")).status).toBe("confirmed");
  expect(m.rpc).not.toHaveBeenCalled();
  expect(m.authorize).not.toHaveBeenCalled();
});
it("does not expire transactions based on a nonfinal failed fork", async () => {
  const row = {
    id: "submission",
    request_id: "request",
    researcher_address: "researcher-wallet",
    status: "submitted",
    signature: "original",
    signed_wire: "SIGNED",
    blockhash: "BLOCK",
  };
  m.userFrom.mockReturnValue(query(row));
  m.rpc.mockResolvedValue({
    value: [{ err: { InstructionError: 1 }, confirmationStatus: "confirmed" }],
  });
  expect((await refreshSubmission(context, "submission")).status).toBe("submitted");
  expect(m.admin).not.toHaveBeenCalled();
});
it("expires a missing transaction only after its blockhash is invalid", async () => {
  const row = {
    id: "submission",
    request_id: "request",
    researcher_address: "researcher-wallet",
    status: "submitted",
    signature: "original",
    signed_wire: "SIGNED",
    blockhash: "BLOCK",
  };
  m.userFrom.mockReturnValue(query(row));
  m.rpc.mockImplementation(async (method) =>
    method === "getSignatureStatuses" ? { value: [null] } : { value: false },
  );
  m.admin.mockResolvedValue({ data: [{ ...row, status: "expired" }], error: null });
  expect((await refreshSubmission(context, "submission")).status).toBe("expired");
  expect(m.admin.mock.calls[0]![1]._action).toBe("expire");
});
