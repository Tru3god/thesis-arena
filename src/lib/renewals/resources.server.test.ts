// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import {
  createRenewalPolicy,
  createRenewalSigner,
  readBillingPublicKey,
  renewalConfiguration,
  revokeRenewalSigner,
  verifyRenewalSignerKey,
} from "./resources.server";
const sign = vi.hoisted(() => vi.fn(() => "signed-delete"));
vi.mock("@privy-io/server-auth/wallet-api", () => ({ generateAuthorizationSignature: sign }));
const c = {
  appId: "app",
  appSecret: "APP-SECRET",
  billingId: "billing",
  policyOwnerId: "policy-owner",
  billingKey: "BILLING-SECRET",
};
const q = (id: string, publicKey = "billing-public") => ({
  id,
  authorization_threshold: 1,
  authorization_keys: [{ public_key: publicKey }],
  user_ids: null,
});
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string) => {
      const id = url.split("/").at(-1)!;
      return response(q(id, id === "policy-owner" ? "policy-public" : "billing-public"));
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("fails closed until explicitly enabled and never needs the policy-owner private key", () => {
  vi.stubEnv("THESIS_RENEWAL_AUTHORIZATION_ENABLED", "false");
  expect(() => renewalConfiguration()).toThrow("not enabled");
  expect(fetch).not.toHaveBeenCalled();
  vi.stubEnv("THESIS_RENEWAL_AUTHORIZATION_ENABLED", "true");
  vi.stubEnv("PRIVY_APP_ID", c.appId);
  vi.stubEnv("PRIVY_APP_SECRET", c.appSecret);
  vi.stubEnv("PRIVY_BILLING_QUORUM_ID", c.billingId);
  vi.stubEnv("PRIVY_POLICY_OWNER_QUORUM_ID", c.policyOwnerId);
  vi.stubEnv("PRIVY_BILLING_AUTHORIZATION_KEY", c.billingKey);
  expect(renewalConfiguration()).toEqual(c);
});
it("rejects owners with the same public key", async () => {
  vi.mocked(fetch).mockImplementation(async (u) => response(q(String(u).split("/").at(-1)!)));
  await expect(readBillingPublicKey(c)).rejects.toThrow("separate keys");
});
it("rejects mixed user/nested signers and multi-key owners", async () => {
  for (const extra of [
    { user_ids: ["user"] },
    { key_quorum_ids: ["nested"] },
    { authorization_keys: [{ public_key: "a" }, { public_key: "b" }] },
  ]) {
    vi.mocked(fetch).mockResolvedValue(response({ ...q("billing"), ...extra }));
    await expect(readBillingPublicKey(c)).rejects.toThrow();
  }
});
it("creates a distinct per-subscription signer without changing any wallet", async () => {
  vi.mocked(fetch).mockResolvedValue(response({ id: "subscription-signer" }));
  await expect(
    createRenewalSigner(c, "00000000-0000-4000-8000-000000000001", "billing-public"),
  ).resolves.toBe("subscription-signer");
  const [url, options] = vi.mocked(fetch).mock.calls[0]!;
  expect(url).toBe("https://api.privy.io/v1/key_quorums");
  expect(JSON.parse(String(options?.body))).toEqual({
    display_name: "THESIS 00000000-0000-4000-8000-000000000001",
    authorization_threshold: 1,
    public_keys: ["billing-public"],
  });
  expect(options?.method).toBe("POST");
});
it("creates an owned restricted policy, never a root wallet policy", async () => {
  vi.mocked(fetch).mockResolvedValue(response({ id: "restricted-policy" }));
  const terms = {
    subscriptionId: "00000000-0000-4000-8000-000000000001",
    amountAtomic: "1000000",
    policyOwnerId: c.policyOwnerId,
    payer: Keypair.generate().publicKey.toBase58(),
    creator: Keypair.generate().publicKey.toBase58(),
    treasury: Keypair.generate().publicKey.toBase58(),
  };
  await createRenewalPolicy(c, terms);
  const [url, opts] = vi.mocked(fetch).mock.calls[0]!;
  expect(url).toBe("https://api.privy.io/v1/policies");
  const body = JSON.parse(String(opts?.body));
  expect(body.owner_id).toBe(c.policyOwnerId);
  expect(body.rules).toHaveLength(2);
  expect(body.rules.every((r: { method: string }) => r.method === "signAndSendTransaction")).toBe(
    true,
  );
  expect(JSON.stringify(body)).not.toContain(c.billingKey);
});
it("rejects an unexpected signer key", async () => {
  vi.mocked(fetch).mockImplementation(async (u) => {
    const id = String(u).split("/").at(-1)!;
    return response(
      q(
        id,
        id === "policy-owner"
          ? "policy-public"
          : id === "billing"
            ? "billing-public"
            : "attacker-public",
      ),
    );
  });
  await expect(verifyRenewalSignerKey(c, "subscription-signer")).rejects.toThrow("does not match");
});
it("never deletes either shared root quorum", async () => {
  for (const id of [c.billingId, c.policyOwnerId])
    await expect(revokeRenewalSigner(c, id)).rejects.toThrow("shared");
  expect(fetch).not.toHaveBeenCalled();
});
it("revokes only the agreed quorum with the official signature, then requires a 404", async () => {
  let deleted = false;
  vi.mocked(fetch).mockImplementation(async (u, opts) => {
    const id = String(u).split("/").at(-1)!;
    if (opts?.method === "DELETE") {
      deleted = true;
      return response({ success: true });
    }
    if (deleted && id === "subscription-signer") return response({}, 404);
    return response(q(id, id === "policy-owner" ? "policy-public" : "billing-public"));
  });
  await expect(revokeRenewalSigner(c, "subscription-signer")).resolves.toBeUndefined();
  const deletions = vi.mocked(fetch).mock.calls.filter(([, o]) => o?.method === "DELETE");
  expect(deletions).toHaveLength(1);
  expect(deletions[0]?.[0]).toBe("https://api.privy.io/v1/key_quorums/subscription-signer");
  expect(sign).toHaveBeenCalledWith(
    expect.objectContaining({
      authorizationPrivateKey: c.billingKey,
      input: expect.objectContaining({ method: "DELETE" }),
    }),
  );
  expect(deletions[0]?.[1]?.headers).toMatchObject({
    "privy-authorization-signature": "signed-delete",
  });
});
it("does not mark an unconfirmed deletion as revoked", async () => {
  await expect(revokeRenewalSigner(c, "subscription-signer")).rejects.toThrow("not been confirmed");
});
it("treats a previously deleted quorum as already revoked", async () => {
  vi.mocked(fetch).mockResolvedValue(response({}, 404));
  await expect(revokeRenewalSigner(c, "subscription-signer")).resolves.toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});
it("does not retry an uncertain provider POST or expose upstream errors", async () => {
  vi.mocked(fetch).mockRejectedValue(new Error(c.appSecret));
  await expect(
    createRenewalSigner(c, "00000000-0000-4000-8000-000000000001", "billing-public"),
  ).rejects.toThrow("interrupted");
  expect(fetch).toHaveBeenCalledTimes(1);
});
