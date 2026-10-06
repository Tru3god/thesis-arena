// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { providerWallets, ownedWallet, type WalletContext } from "./identity.server";
const s = vi.hoisted(() => ({ lookup: vi.fn(), record: vi.fn(), user: vi.fn(), read: vi.fn() }));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    getUserByCustomAuthId = s.lookup;
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: s.record } }));
const uid = "11111111-1111-4111-8111-111111111111",
  sid = "22222222-2222-4222-8222-222222222222";
const context = {
  userId: uid,
  claims: { session_id: sid },
  supabase: { auth: { getUser: s.user }, rpc: s.read },
} as unknown as WalletContext;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VITE_PRIVY_APP_ID", "test-app");
  vi.stubEnv("PRIVY_APP_SECRET", "test-secret");
  s.user.mockResolvedValue({
    data: {
      user: {
        id: uid,
        email: "verified@example.test",
        email_confirmed_at: "2026-10-06",
        is_anonymous: false,
      },
    },
    error: null,
  });
  s.record.mockResolvedValue({ error: null });
  s.lookup.mockResolvedValue({
    id: "did:privy:test",
    linkedAccounts: [
      { type: "custom_auth", customUserId: uid },
      {
        type: "wallet",
        walletClientType: "privy",
        connectorType: "embedded",
        chainType: "ethereum",
        hdWalletIndex: 0,
        id: "wallet-id",
        address: "0x" + "a".repeat(40),
      },
      {
        type: "wallet",
        walletClientType: "external",
        connectorType: "injected",
        chainType: "solana",
        address: "untrusted-external",
      },
    ],
  });
});
it("records only server-looked-up embedded metadata for the verified THESIS user", async () => {
  expect(await providerWallets(context)).toEqual([
    { family: "ethereum", address: "0x" + "a".repeat(40) },
  ]);
  expect(s.lookup).toHaveBeenCalledWith(uid);
  expect(s.record).toHaveBeenCalledTimes(1);
  expect(s.record).toHaveBeenCalledWith("record_embedded_wallet_metadata", {
    _user_id: uid,
    _session_id: sid,
    _privy_user_id: "did:privy:test",
    _wallet_id: "wallet-id",
    _chain_type: "ethereum",
    _address: "0x" + "a".repeat(40),
  });
  expect(JSON.stringify(s.record.mock.calls)).not.toContain("secret");
});
it("rejects mismatched, unverified and anonymous THESIS accounts before provider lookup", async () => {
  for (const user of [
    { id: "other", email: "x", email_confirmed_at: "yes" },
    { id: uid, email: "x", is_anonymous: false },
    { id: uid, email: "x", email_confirmed_at: "yes", is_anonymous: true },
  ]) {
    s.user.mockResolvedValue({ data: { user }, error: null });
    await expect(providerWallets(context)).rejects.toThrow("Sign in again");
  }
  expect(s.lookup).not.toHaveBeenCalled();
  expect(s.record).not.toHaveBeenCalled();
});
it("rejects a Privy user whose custom auth identity does not match THESIS", async () => {
  s.lookup.mockResolvedValue({
    id: "other",
    linkedAccounts: [{ type: "custom_auth", customUserId: "other" }],
  });
  await expect(providerWallets(context)).rejects.toThrow("not linked");
  expect(s.record).not.toHaveBeenCalled();
});
it("uses the authenticated session read instead of trusting browser-supplied addresses", async () => {
  s.read.mockResolvedValue({
    data: [{ chain_type: "solana", address: "verified-address" }],
    error: null,
  });
  expect(await ownedWallet(context, "solana")).toBe("verified-address");
  expect(s.read).toHaveBeenCalledWith("read_embedded_wallet_metadata");
  expect(s.lookup).not.toHaveBeenCalled();
  s.read.mockResolvedValue({ data: null, error: { message: "revoked session" } });
  await expect(ownedWallet(context, "solana")).rejects.toThrow("active wallet session");
});
