// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { WalletContext } from "@/lib/wallet/identity.server";
const state = vi.hoisted(() => ({
  from: vi.fn(),
  owned: vi.fn(),
  build: vi.fn(),
  insert: vi.fn(),
  profile: vi.fn(),
  filters: [] as unknown[][],
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: state.from } }));
vi.mock("@/lib/wallet/identity.server", () => ({ ownedWallet: state.owned }));
vi.mock("./chain.server", () => ({
  treasuryAddress: () => "treasury",
  buildTip: state.build,
  verifyTipTransaction: vi.fn(),
}));
import { prepareTip } from "./service.server";
import { profileTipInput } from "./input";
const context = {
  userId: "payer",
  claims: { session_id: "session" },
  supabase: {
    from: () => {
      let selected = "";
      const q = {
        select: (s: string) => {
          selected = s;
          return q;
        },
        eq: () => q,
        maybeSingle: () => state.profile(selected),
      };
      return q;
    },
  },
} as unknown as WalletContext;
beforeEach(() => {
  vi.resetAllMocks();
  state.filters = [];
  state.owned.mockResolvedValue("payer-wallet");
  state.profile.mockImplementation((s: string) =>
    Promise.resolve({ data: s === "id" ? { id: "creator" } : { username: "alice" }, error: null }),
  );
  state.build.mockResolvedValue({
    split: {
      gross: "1000000",
      creator: "990000",
      platform: "10000",
      feePolicy: "usdc-1pct-cap-0.10-v1",
    },
    digest: "digest",
    transfer: { expires: Date.now() + 60000 },
  });
  state.insert.mockResolvedValue({ error: null });
  state.from.mockImplementation((table: string) => {
    const q = {
      select: () => q,
      eq: (...args: unknown[]) => {
        state.filters.push([table, ...args]);
        return q;
      },
      maybeSingle: () =>
        Promise.resolve({
          data: table === "user_embedded_wallets" ? { address: "creator-wallet" } : null,
          error: null,
        }),
      insert: state.insert,
    };
    return q;
  });
});
it("resolves a profile recipient and verified wallet, saving the capped-fee receipt with no thesis", async () => {
  const result = await prepareTip(context, { id: "tip", profileId: "creator", amount: "1" });
  expect(state.owned).toHaveBeenCalledWith(context, "solana");
  expect(state.filters).toContainEqual(["user_embedded_wallets", "user_id", "creator"]);
  expect(state.filters).toContainEqual(["thesis_tips", "payer_id", "payer"]);
  expect(state.build).toHaveBeenCalledWith(
    "tip",
    "payer-wallet",
    "creator-wallet",
    "treasury",
    "1",
  );
  expect(state.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      thesis_id: null,
      creator_id: "creator",
      payer_id: "payer",
      creator_atomic: "990000",
      platform_atomic: "10000",
    }),
  );
  expect(result.creatorHandle).toBe("alice");
});
it("rejects a missing profile and self-tipping before constructing a transaction", async () => {
  state.profile.mockResolvedValueOnce({ data: null, error: null });
  await expect(
    prepareTip(context, { id: "tip", profileId: "creator", amount: "1" }),
  ).rejects.toThrow("Profile not found");
  state.profile.mockResolvedValueOnce({ data: { id: "payer" }, error: null });
  await expect(prepareTip(context, { id: "tip", profileId: "payer", amount: "1" })).rejects.toThrow(
    "yourself",
  );
  expect(state.build).not.toHaveBeenCalled();
});
it("rejects client recipient addresses and mixed thesis/profile targets", () => {
  const data = { id: crypto.randomUUID(), profileId: crypto.randomUUID(), amount: "1" };
  expect(profileTipInput.parse(data)).toEqual(data);
  for (const key of ["creatorAddress", "treasuryAddress", "thesisId", "status"])
    expect(() => profileTipInput.parse({ ...data, [key]: crypto.randomUUID() })).toThrow();
});
