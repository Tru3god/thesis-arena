// @vitest-environment node
import type { WalletContext } from "@/lib/wallet/identity.server";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  dbRpc: vi.fn(),
  owned: vi.fn(),
  from: vi.fn(),
  verify: vi.fn(),
  addresses: vi.fn(),
  instruction: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.dbRpc } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: mocks.owned }));
vi.mock("./chain.server", () => ({
  bountyRpc: () => mocks.rpc,
  bountyAddresses: mocks.addresses,
  fundingInstruction: mocks.instruction,
  verifyBountyFunding: mocks.verify,
}));
import { prepareBounty, confirmBounty, requireBountyDevnetBackend } from "./service.server";
import { BOUNTY_GENESIS } from "./model";
const context = {
  userId: "alice",
  claims: { session_id: "session" },
  supabase: { from: mocks.from },
} as unknown as WalletContext;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("THESIS_BOUNTY_DEVNET_BACKEND_ENABLED", "true");
  vi.stubEnv("THESIS_BOUNTY_DEVNET_RPC_URL", "https://example.invalid");
});
afterEach(() => vi.unstubAllEnvs());
it("defaults to disabled, without accessing wallets or database", async () => {
  vi.stubEnv("THESIS_BOUNTY_DEVNET_BACKEND_ENABLED", "");
  await expect(prepareBounty(context, { id: "request", revision: 1 })).rejects.toThrow(
    "not available",
  );
  expect(mocks.owned).not.toHaveBeenCalled();
  expect(mocks.dbRpc).not.toHaveBeenCalled();
});
it("requires a server-only provider setting", () => {
  vi.stubEnv("THESIS_BOUNTY_DEVNET_RPC_URL", "");
  expect(requireBountyDevnetBackend).toThrow("not configured");
});
it("rejects the wrong chain before freezing a request", async () => {
  mocks.rpc.mockResolvedValue("mainnet");
  await expect(prepareBounty(context, { id: "request", revision: 1 })).rejects.toThrow("devnet");
  expect(mocks.dbRpc).not.toHaveBeenCalled();
  expect(mocks.owned).not.toHaveBeenCalled();
});
it("uses only the authenticated user/session and verified wallet for preparation", async () => {
  mocks.rpc.mockResolvedValue(BOUNTY_GENESIS);
  mocks.owned.mockResolvedValue("host");
  mocks.addresses.mockResolvedValue({ escrow: "escrow", vault: "vault" });
  mocks.dbRpc.mockResolvedValue({
    data: [{ request_id: "request", funded_at: null }],
    error: null,
  });
  mocks.instruction.mockResolvedValue({});
  await prepareBounty(context, { id: "request", revision: 7 });
  expect(mocks.dbRpc).toHaveBeenCalledWith("prepare_research_bounty_funding", {
    _user_id: "alice",
    _session_id: "session",
    _request_id: "request",
    _revision: 7,
    _host: "host",
    _escrow: "escrow",
    _vault: "vault",
  });
});
function readRow(row: unknown) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  mocks.from.mockReturnValue(query);
  return query;
}
it("cannot confirm another wallet's request", async () => {
  mocks.owned.mockResolvedValue("host");
  readRow({ host_address: "other" });
  await expect(confirmBounty(context, { id: "request", signature: "signature" })).rejects.toThrow(
    "not found",
  );
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.dbRpc).not.toHaveBeenCalled();
});
it("rejects replacement deposits rather than accepting a second receipt", async () => {
  mocks.owned.mockResolvedValue("host");
  readRow({ host_address: "host", funding_signature: "original" });
  await expect(confirmBounty(context, { id: "request", signature: "replacement" })).rejects.toThrow(
    "existing transaction",
  );
  expect(mocks.verify).not.toHaveBeenCalled();
});
it("keeps provider errors out of the response and never records failed evidence", async () => {
  mocks.owned.mockResolvedValue("host");
  readRow({ host_address: "host", funding_signature: null });
  mocks.verify.mockRejectedValue(new Error("secret RPC URL"));
  await expect(confirmBounty(context, { id: "request", signature: "signature" })).rejects.toThrow(
    "Retry the same transaction",
  );
  expect(mocks.dbRpc).not.toHaveBeenCalled();
});
