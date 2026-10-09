// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { checkTip } from "./service.server";
import type { WalletContext } from "@/lib/wallet/identity.server";
const s = vi.hoisted(() => ({
  from: vi.fn(),
  owned: vi.fn(),
  sol: vi.fn(),
  verify: vi.fn(),
  row: null as null | Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  filters: [] as unknown[][],
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: s.from } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: s.owned }));
vi.mock("@/lib/wallet/chain.server", () => ({ sol: s.sol, checkNetwork: vi.fn() }));
vi.mock("./chain.server", () => ({
  verifyTipTransaction: s.verify,
  treasuryAddress: vi.fn(),
  buildTip: vi.fn(),
}));
const context = { userId: "payer", supabase: {}, claims: {} } as WalletContext;
beforeEach(() => {
  vi.resetAllMocks();
  s.updates = [];
  s.filters = [];
  s.row = {
    id: "tip",
    payer_address: "wallet",
    message_digest: "digest",
    signature: null,
    status: "quoted",
  };
  s.owned.mockResolvedValue("wallet");
  s.sol.mockResolvedValue(null);
  s.verify.mockReturnValue("confirmed");
  s.from.mockImplementation(() => {
    let update: Record<string, unknown> | null = null;
    const q: { [k: string]: unknown } = {};
    for (const method of ["select", "eq", "is"])
      q[method] = (...args: unknown[]) => {
        s.filters.push([method, ...args]);
        return q;
      };
    q["update"] = (data: Record<string, unknown>) => {
      update = data;
      return q;
    };
    q["maybeSingle"] = () => Promise.resolve({ data: s.row, error: null });
    q["then"] = (resolve: (value: unknown) => void) => {
      if (update) {
        s.updates.push(update);
        Object.assign(s.row!, update);
      }
      return Promise.resolve({ error: null }).then(resolve);
    };
    return q;
  });
});
it("checks active wallet ownership and leaves pending signatures uncredited", async () => {
  expect(await checkTip(context, "tip", "signature")).toEqual({
    status: "pending",
    signature: "signature",
  });
  expect(s.owned).toHaveBeenCalledWith(context, "solana");
  expect(s.filters).toContainEqual(["eq", "payer_id", "payer"]);
  expect(s.updates).toEqual([]);
  expect(s.sol).toHaveBeenCalledWith("getTransaction", [
    "signature",
    { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ]);
});
it("does not bind an unrelated signature or save a successful receipt without matching proof", async () => {
  s.sol.mockResolvedValue({ slot: 123 });
  s.verify.mockImplementation(() => {
    throw new Error("Invalid proof");
  });
  await expect(checkTip(context, "tip", "unrelated")).rejects.toThrow("Invalid proof");
  expect(s.updates).toEqual([]);
});
it("records a matching finalized proof once and makes verification retries idempotent", async () => {
  s.sol.mockResolvedValue({ slot: 123 });
  expect(await checkTip(context, "tip", "signature")).toEqual({
    status: "confirmed",
    signature: "signature",
  });
  expect(s.updates).toHaveLength(2);
  expect(s.updates[1]).toMatchObject({ status: "confirmed", finalized_slot: 123 });
  await checkTip(context, "tip", "signature");
  expect(s.updates).toHaveLength(2);
  await expect(checkTip(context, "tip", "another")).rejects.toThrow("another transaction");
});
it("refuses another wallet or a revoked session before checking a payment", async () => {
  s.row!["payer_address"] = "another-wallet";
  await expect(checkTip(context, "tip", "signature")).rejects.toThrow("not found");
  s.owned.mockRejectedValue(new Error("Revoked session"));
  await expect(checkTip(context, "tip", "signature")).rejects.toThrow("Revoked session");
  expect(s.sol).not.toHaveBeenCalled();
  expect(s.updates).toEqual([]);
});
