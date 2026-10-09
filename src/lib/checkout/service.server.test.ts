// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { prepareResearchPayment, verifyResearchPayment } from "./service.server";
import type { WalletContext } from "@/lib/wallet/identity.server";
const s = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  owned: vi.fn(),
  sol: vi.fn(),
  verify: vi.fn(),
  build: vi.fn(),
  setting: vi.fn(),
  row: null as null | Record<string, unknown>,
  filters: [] as unknown[][],
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: s.from, rpc: s.rpc },
}));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: s.owned }));
vi.mock("@/lib/wallet/chain.server", () => ({ sol: s.sol, checkNetwork: vi.fn() }));
vi.mock("@/lib/tips/chain.server", () => ({
  verifyTipTransaction: s.verify,
  buildTip: s.build,
  treasuryAddress: () => "treasury",
}));
vi.mock("@/lib/tips/env.server", () => ({ tipSetting: s.setting }));
const context = {
  userId: "buyer",
  claims: { session_id: "session" },
  supabase: {},
} as WalletContext;
beforeEach(() => {
  vi.resetAllMocks();
  s.filters = [];
  s.row = {
    id: "payment",
    kind: "premium",
    version_id: "version",
    payer_address: "wallet",
    status: "quoted",
    message_digest: "digest",
    signature: null,
    subscription_id: null,
  };
  s.owned.mockResolvedValue("wallet");
  s.sol.mockResolvedValue(null);
  s.verify.mockReturnValue("confirmed");
  s.setting.mockReturnValue("true");
  s.rpc.mockResolvedValue({ data: {}, error: null });
  s.from.mockImplementation(() => {
    const q: Record<string, unknown> = {};
    for (const method of ["select", "eq"])
      q[method] = (...args: unknown[]) => {
        s.filters.push([method, ...args]);
        return q;
      };
    q["maybeSingle"] = async () => ({ data: s.row, error: null });
    return q;
  });
});
it("does not grant access while finalization is pending", async () => {
  expect(await verifyResearchPayment(context, "payment", "signature")).toEqual({
    status: "pending",
    signature: "signature",
    subscriptionId: null,
    accessGranted: false,
  });
  expect(s.filters).toContainEqual(["eq", "payer_id", "buyer"]);
  expect(s.sol).toHaveBeenCalledWith("getTransaction", [
    "signature",
    { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ]);
  expect(s.rpc).not.toHaveBeenCalled();
});
it("rejects unrelated proofs before recording payment or access", async () => {
  s.sol.mockResolvedValue({ slot: 123 });
  s.verify.mockImplementation(() => {
    throw new Error("Different message");
  });
  await expect(verifyResearchPayment(context, "payment", "wrong")).rejects.toThrow(
    "Different message",
  );
  expect(s.rpc).not.toHaveBeenCalled();
});
it("records receipt and access atomically through the backend-only RPC", async () => {
  s.sol.mockResolvedValue({ slot: 123 });
  expect(await verifyResearchPayment(context, "payment", "signature")).toMatchObject({
    status: "confirmed",
  });
  expect(s.rpc).toHaveBeenCalledWith("settle_direct_research_payment", {
    _id: "payment",
    _buyer: "buyer",
    _session: "session",
    _signature: "signature",
    _digest: "digest",
    _status: "confirmed",
    _slot: 123,
  });
});
it("reconciles receipts even when new checkout is disabled", async () => {
  s.setting.mockReturnValue("false");
  s.sol.mockResolvedValue({ slot: 123 });
  await verifyResearchPayment(context, "payment", "signature");
  expect(s.rpc).toHaveBeenCalledTimes(1);
  await expect(
    prepareResearchPayment(context, { id: "new", kind: "premium", targetId: "version" }),
  ).rejects.toThrow("not enabled");
});
it("blocks another wallet and revoked authentication before RPC verification", async () => {
  s.row!["payer_address"] = "other-wallet";
  await expect(verifyResearchPayment(context, "payment", "signature")).rejects.toThrow("not found");
  expect(s.sol).not.toHaveBeenCalled();
  s.owned.mockRejectedValue(new Error("Revoked"));
  await expect(verifyResearchPayment(context, "payment", "signature")).rejects.toThrow("Revoked");
  expect(s.rpc).not.toHaveBeenCalled();
});
it("makes finalized retries idempotent and refuses a different signature", async () => {
  Object.assign(s.row!, { signature: "signature", status: "confirmed" });
  await verifyResearchPayment(context, "payment", "signature");
  expect(s.sol).not.toHaveBeenCalled();
  expect(s.rpc).not.toHaveBeenCalled();
  await expect(verifyResearchPayment(context, "payment", "other")).rejects.toThrow(
    "another signature",
  );
});
it("does not suggest repaying after chain success but database failure", async () => {
  s.sol.mockResolvedValue({ slot: 123 });
  s.rpc.mockResolvedValue({ error: { message: "private db info" }, data: null });
  await expect(verifyResearchPayment(context, "payment", "signature")).rejects.toThrow(
    "retry verification, not payment",
  );
});

it("records a cancelled subscription payment without claiming access", async () => {
  Object.assign(s.row!, {
    kind: "subscription",
    creator_id: "creator",
    subscription_id: "membership",
  });
  context.supabase = {
    rpc: vi.fn().mockResolvedValue({
      data: { id: "membership", active: false, status: "cancelled" },
      error: null,
    }),
  } as unknown as WalletContext["supabase"];
  s.sol.mockResolvedValue({ slot: 123 });
  expect(await verifyResearchPayment(context, "payment", "signature")).toMatchObject({
    status: "confirmed",
    accessGranted: false,
  });
});
