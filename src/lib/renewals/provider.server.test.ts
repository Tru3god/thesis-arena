import { beforeEach, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import { renewalPolicy } from "./policy.server";
import { verifyProviderRenewalSigner } from "./provider.server";
import type { WalletContext } from "@/lib/wallet/identity.server";
const s = vi.hoisted(() => ({ user: vi.fn(), wallet: vi.fn(), active: vi.fn() }));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    getUserByCustomAuthId = s.user;
    walletApi = { getWallet: s.wallet };
  },
}));
vi.mock("@/lib/wallet/identity.server", () => ({ activeUser: s.active }));
const terms = {
  subscriptionId: "00000000-0000-4000-8000-000000000001",
  payer: Keypair.generate().publicKey.toBase58(),
  creator: Keypair.generate().publicKey.toBase58(),
  treasury: Keypair.generate().publicKey.toBase58(),
  amountAtomic: "1000000",
  policyOwnerId: "owner",
  walletId: "wallet",
  signerId: "signer",
  policyId: "policy",
};
const context = { userId: "user" } as WalletContext;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("PRIVY_APP_ID", "app");
  vi.stubEnv("PRIVY_APP_SECRET", "secret");
  s.active.mockResolvedValue({});
  s.user.mockResolvedValue({
    linkedAccounts: [
      { type: "custom_auth", customUserId: "user" },
      {
        type: "wallet",
        id: "wallet",
        address: terms.payer,
        chainType: "solana",
        walletClientType: "privy",
        connectorType: "embedded",
        hdWalletIndex: 0,
      },
    ],
  });
  s.wallet.mockResolvedValue({
    id: "wallet",
    address: terms.payer,
    chainType: "solana",
    additionalSigners: [{ signerId: "signer", overridePolicyIds: ["policy"] }],
  });
  const p = await renewalPolicy(terms);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "policy",
        version: "1.0",
        chain_type: "solana",
        owner_id: "owner",
        rules: p.rules.map((r) => ({
          ...r,
          conditions: r.conditions.map((c) => ({
            field_source: c.fieldSource,
            field: c.field,
            operator: c.operator,
            value: c.value,
          })),
        })),
      }),
    }),
  );
});
it("verifies provider records without creating or signing a transaction", async () => {
  await expect(verifyProviderRenewalSigner(context, terms)).resolves.toEqual({
    walletId: "wallet",
    signerId: "signer",
    policyId: "policy",
  });
  expect(fetch).toHaveBeenCalledWith(
    "https://api.privy.io/v1/policies/policy",
    expect.objectContaining({ redirect: "error" }),
  );
});
it("rejects a mismatched account before inspecting permissions", async () => {
  s.user.mockResolvedValue({ linkedAccounts: [] });
  await expect(verifyProviderRenewalSigner(context, terms)).rejects.toThrow("not linked");
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects an unrestricted signer", async () => {
  s.wallet.mockResolvedValue({
    id: "wallet",
    address: terms.payer,
    chainType: "solana",
    additionalSigners: [{ signerId: "signer", overridePolicyIds: [] }],
  });
  await expect(verifyProviderRenewalSigner(context, terms)).rejects.toThrow("not attached");
  expect(fetch).not.toHaveBeenCalled();
});
it("sanitizes provider failures", async () => {
  s.wallet.mockRejectedValue(new Error("Authorization: SECRET upstream error"));
  await expect(verifyProviderRenewalSigner(context, terms)).rejects.toThrow(
    "Could not verify renewal permissions. Please retry.",
  );
});
it("fails closed when policy ownership is missing", async () => {
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({
      id: "policy",
      version: "1.0",
      chain_type: "solana",
      owner_id: null,
      rules: [],
    }),
  } as Response);
  await expect(verifyProviderRenewalSigner(context, terms)).rejects.toThrow(
    "permissions do not match",
  );
});
