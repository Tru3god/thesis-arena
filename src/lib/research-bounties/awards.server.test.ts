// @vitest-environment node
import type { WalletContext } from "@/lib/wallet/identity.server";
const m = vi.hoisted(() => ({
  admin: vi.fn(),
  from: vi.fn(),
  owned: vi.fn(),
  rpc: vi.fn(),
  proof: vi.fn(),
  eligible: vi.fn(),
  build: vi.fn(),
  authorize: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: m.admin } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: m.owned }));
vi.mock("./chain.server", () => ({ bountyRpc: () => m.rpc, verifyBountyFunding: m.proof }));
vi.mock("./awards-chain.server", () => ({
  eligibleAward: m.eligible,
  buildAwardWire: m.build,
  authorizeAwardWire: m.authorize,
  verifyAwardReceipt: m.verify,
}));
import { prepareAward, sendAward, refreshAward } from "./awards.server";
const context = {
  userId: "host",
  claims: { session_id: "session" },
  supabase: { from: m.from },
} as unknown as WalletContext;
const funding = {
  request_id: "request",
  user_id: "host",
  host_address: "host-wallet",
  funding_signature: "funding",
};
const row = {
  id: "proposal",
  request_id: "request",
  submission_id: "submission",
  researcher_address: "researcher",
  status: "prepared",
  unsigned_wire: "UNSIGNED",
  slot_index: 0,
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
  vi.stubEnv("THESIS_BOUNTY_DEVNET_AWARDS_ENABLED", "true");
  vi.stubEnv("THESIS_BOUNTY_DEVNET_RPC_URL", "https://example.invalid");
  m.owned.mockResolvedValue("host-wallet");
  m.from.mockImplementation((table) =>
    query(
      table === "research_bounty_funding"
        ? funding
        : table === "research_bounty_submissions"
          ? { id: "submission" }
          : row,
    ),
  );
  m.proof.mockResolvedValue({ slot: 100, state: {}, chainTime: 100 });
});
afterEach(() => vi.unstubAllEnvs());
it("keeps all signing and writes disabled by default", async () => {
  vi.stubEnv("THESIS_BOUNTY_DEVNET_AWARDS_ENABLED", "");
  await expect(
    prepareAward(context, {
      id: "proposal",
      requestId: "request",
      submissionId: "submission",
      slot: 0,
    }),
  ).rejects.toThrow("not enabled");
  expect(m.owned).not.toHaveBeenCalled();
  expect(m.admin).not.toHaveBeenCalled();
});
it("rejects a non-host before reading private research or preparing a transaction", async () => {
  m.from.mockReturnValue(query(null));
  await expect(
    prepareAward(context, {
      id: "proposal",
      requestId: "request",
      submissionId: "submission",
      slot: 0,
    }),
  ).rejects.toThrow("not owned");
  expect(m.build).not.toHaveBeenCalled();
});
it("requires the original verified host wallet", async () => {
  m.owned.mockResolvedValue("other");
  await expect(
    prepareAward(context, {
      id: "proposal",
      requestId: "request",
      submissionId: "submission",
      slot: 0,
    }),
  ).rejects.toThrow("original host");
  expect(m.admin).not.toHaveBeenCalled();
});
it("checks fresh on-chain eligibility before writing an immutable proposal", async () => {
  m.eligible.mockImplementation(() => {
    throw new Error("Duplicate winner");
  });
  await expect(
    prepareAward(context, {
      id: "proposal",
      requestId: "request",
      submissionId: "submission",
      slot: 0,
    }),
  ).rejects.toThrow("Duplicate");
  expect(m.proof).toHaveBeenCalled();
  expect(m.admin).not.toHaveBeenCalled();
});
it("stages the exact authorized transaction before attempting broadcast", async () => {
  const order: string[] = [];
  m.authorize.mockResolvedValue({ wire: "SIGNED", signature: "original" });
  m.admin.mockImplementation(async (_fn, args) => {
    order.push(args._action);
    return {
      data: [{ ...row, status: "submitted", signature: "original", signed_wire: "SIGNED" }],
      error: null,
    };
  });
  m.verify.mockRejectedValue(new Error("pending"));
  m.rpc.mockImplementation(async (method) => {
    order.push(method);
    return "original";
  });
  expect((await sendAward(context, "proposal", "USER-SIGNED")).signature).toBe("original");
  expect(order).toEqual(["stage", "sendTransaction"]);
  expect(m.authorize).toHaveBeenCalledWith(row, "host-wallet", "USER-SIGNED");
});
it("recovers finalized receipts without signing or broadcasting again", async () => {
  m.from.mockImplementation((table) =>
    query(
      table === "research_bounty_funding"
        ? funding
        : { ...row, status: "submitted", signed_wire: "SIGNED", signature: "original" },
    ),
  );
  m.verify.mockResolvedValue({
    signature: "original",
    slot: 101,
    confirmedAt: new Date().toISOString(),
  });
  m.admin.mockResolvedValue({ data: [{ ...row, status: "confirmed" }], error: null });
  expect((await sendAward(context, "proposal")).status).toBe("confirmed");
  expect(m.rpc).not.toHaveBeenCalled();
  expect(m.authorize).not.toHaveBeenCalled();
});
it("does not expire a possibly live transaction while its blockhash remains valid", async () => {
  m.from.mockImplementation((table) =>
    query(
      table === "research_bounty_funding"
        ? funding
        : { ...row, status: "submitted", blockhash: "BLOCK", signature: "original" },
    ),
  );
  m.rpc.mockImplementation(async (method) =>
    method === "getSignatureStatuses" ? { value: [null] } : { value: true },
  );
  expect((await refreshAward(context, "proposal")).status).toBe("submitted");
  expect(m.admin).not.toHaveBeenCalled();
});
