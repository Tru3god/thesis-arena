// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { submitRenewal, findRenewalSignature, SOLANA_CAIP2 } from "./billing.server";
const sign = vi.hoisted(() => vi.fn());
vi.mock("@privy-io/server-auth/wallet-api", () => ({ generateAuthorizationSignature: sign }));
vi.mock("./resources.server", () => ({
  renewalConfiguration: () => ({
    appId: "app",
    appSecret: "server-secret",
    billingKey: "authorization-key",
  }),
}));
const id = crypto.randomUUID(),
  signature = "4".repeat(88);
beforeEach(() => {
  vi.clearAllMocks();
  sign.mockReturnValue("official-signature");
  vi.stubGlobal("fetch", vi.fn());
});
it("uses official request signing, stable reference/idempotency identity and only Solana mainnet", async () => {
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        method: "signAndSendTransaction",
        data: { hash: signature, caip2: SOLANA_CAIP2 },
      }),
    ),
  );
  expect(await submitRenewal("wallet", id, "transaction")).toBe(signature);
  const [url, options] = vi.mocked(fetch).mock.calls[0]!;
  expect(url).toBe("https://api.privy.io/v1/wallets/wallet/rpc");
  expect(JSON.parse(String(options?.body))).toEqual({
    method: "signAndSendTransaction",
    caip2: SOLANA_CAIP2,
    sponsor: false,
    reference_id: id,
    params: { transaction: "transaction", encoding: "base64" },
  });
  expect(options?.headers).toEqual(
    expect.objectContaining({
      "privy-idempotency-key": id,
      "privy-authorization-signature": "official-signature",
    }),
  );
  expect(sign).toHaveBeenCalledWith(
    expect.objectContaining({
      authorizationPrivateKey: "authorization-key",
      input: expect.objectContaining({
        method: "POST",
        url,
        headers: { "privy-app-id": "app", "privy-idempotency-key": id },
      }),
    }),
  );
});
it.each([400, 429, 500])("never retries HTTP %s and sanitizes errors", async (status) => {
  vi.mocked(fetch).mockResolvedValue(new Response("secret-provider-details", { status }));
  await expect(submitRenewal("wallet", id, "transaction")).rejects.toThrow(
    "requires reconciliation",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("treats an empty reference lookup as unknown and validates owner, chain and unique result", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ transactions: [] })));
  expect(await findRenewalSignature("wallet", id)).toBe(null);
  const item = {
    wallet_id: "wallet",
    reference_id: id,
    caip2: SOLANA_CAIP2,
    transaction_hash: signature,
  };
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ transactions: [item] })));
  expect(await findRenewalSignature("wallet", id)).toBe(signature);
  for (const items of [
    [item, item],
    [{ ...item, wallet_id: "other" }],
    [{ ...item, reference_id: "other" }],
    [{ ...item, caip2: "solana:devnet" }],
  ]) {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ transactions: items })));
    await expect(findRenewalSignature("wallet", id)).rejects.toThrow("operator review");
  }
});
