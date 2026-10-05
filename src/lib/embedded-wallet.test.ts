// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Keypair, Transaction, SystemProgram } from "@solana/web3.js";
const auth = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), refreshSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
import {
  checkedWalletTransaction,
  externalWalletJwt,
  checkWalletJwt,
  walletAuthFailure,
  walletChain,
} from "./embedded-wallet";
function fixture() {
  const payer = Keypair.generate(),
    quote = Keypair.generate();
  const tx = new Transaction({
    feePayer: payer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
  }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: quote.publicKey, lamports: 1 }),
    SystemProgram.transfer({ fromPubkey: quote.publicKey, toPubkey: payer.publicKey, lamports: 1 }),
  );
  tx.partialSign(quote);
  return { payer, quote, tx };
}
describe("embedded wallet purchase authorization", () => {
  it("accepts a real payer signature while preserving server authorization", () => {
    const { payer, tx } = fixture();
    const signed = Transaction.from(tx.serialize({ requireAllSignatures: false }));
    signed.partialSign(payer);
    expect(checkedWalletTransaction(tx, signed.serialize()).verifySignatures()).toBe(true);
  });
  it("rejects a modified purchase even when both signatures are valid", () => {
    const { payer, quote, tx } = fixture();
    const modified = Transaction.from(tx.serialize({ requireAllSignatures: false }));
    modified.recentBlockhash = Keypair.generate().publicKey.toBase58();
    modified.sign(payer, quote);
    expect(() => checkedWalletTransaction(tx, modified.serialize())).toThrow(
      "changed the purchase",
    );
  });
  it("rejects a missing server signature and unsigned payer", () => {
    const { payer, tx } = fixture();
    const signed = Transaction.from(tx.serialize({ requireAllSignatures: false }));
    signed.sign(payer);
    expect(() =>
      checkedWalletTransaction(tx, signed.serialize({ requireAllSignatures: false })),
    ).toThrow("preserve");
    expect(() =>
      checkedWalletTransaction(tx, tx.serialize({ requireAllSignatures: false })),
    ).toThrow("invalid purchase signature");
  });
});
const issuer = "https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1";
function token(
  header: Record<string, unknown> = { alg: "ES256", kid: "public-key-id" },
  claims: Record<string, unknown> = {},
) {
  return (
    [
      header,
      {
        sub: "owner",
        iss: issuer,
        aud: "authenticated",
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...claims,
      },
    ]
      .map((p) => Buffer.from(JSON.stringify(p)).toString("base64url"))
      .join(".") + ".signature"
  );
}
let activeToken: string;
afterEach(() => vi.unstubAllEnvs());
describe("Supabase wallet identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", issuer.replace("/auth/v1", ""));
    activeToken = token();
    auth.getSession.mockImplementation(async () => ({
      data: { session: { user: { id: "owner" }, access_token: activeToken } },
    }));
    auth.refreshSession.mockImplementation(async () => {
      activeToken = token();
      return { data: { session: { user: { id: "owner" }, access_token: activeToken } } };
    });
    auth.getUser.mockResolvedValue({ data: { user: { id: "owner", is_anonymous: false } } });
  });
  it("reads a fresh verified token for the same account", async () => {
    expect(await externalWalletJwt("owner")).toBe(activeToken);
    expect(auth.getUser).toHaveBeenCalledWith(activeToken);
  });
  it("rejects a switched account, unverified session, and anonymous user", async () => {
    await expect(externalWalletJwt("other")).rejects.toThrow("Sign in again");
    auth.getUser.mockResolvedValue({ data: { user: { id: "other" } } });
    await expect(externalWalletJwt("owner")).rejects.toThrow();
    auth.getUser.mockResolvedValue({ data: { user: { id: "owner", is_anonymous: true } } });
    await expect(externalWalletJwt("owner")).rejects.toThrow();
  });
  it("refreshes a legacy session once before trying Privy", async () => {
    activeToken = token({ alg: "HS256" });
    const result = await externalWalletJwt("owner", { refreshLegacy: true });
    expect(result).toBe(activeToken);
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    expect(() => checkWalletJwt(result, "owner", issuer)).not.toThrow();
  });
  it("reports incompatible signing configuration without an endless refresh loop", async () => {
    activeToken = token({ alg: "HS256" });
    auth.refreshSession.mockImplementation(async () => ({
      data: { session: { user: { id: "owner" }, access_token: activeToken } },
    }));
    await expect(externalWalletJwt("owner", { refreshLegacy: true })).rejects.toThrow(
      "older signing key",
    );
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    await expect(externalWalletJwt("owner")).rejects.toThrow("older signing key");
    expect(auth.refreshSession).toHaveBeenCalledOnce();
  });
  it("rejects an account switched while getUser was verifying the token", async () => {
    auth.getSession
      .mockResolvedValueOnce({
        data: { session: { user: { id: "owner" }, access_token: activeToken } },
      })
      .mockResolvedValueOnce({ data: { session: { user: { id: "other" } } } });
    await expect(externalWalletJwt("owner")).rejects.toThrow("account changed");
  });
  it("does not refresh another user's session", async () => {
    await expect(externalWalletJwt("other", { refresh: true })).rejects.toThrow("Sign in again");
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });
});

describe("wallet JWT diagnostics", () => {
  it("rejects mismatched issuer, subject, audience, key and expiry", () => {
    for (const claims of [{ iss: "other" }, { sub: "other" }, { aud: "other" }, { exp: 0 }])
      expect(() => checkWalletJwt(token(undefined, claims), "owner", issuer)).toThrow();
    expect(() => checkWalletJwt(token({ alg: "ES256" }), "owner", issuer)).toThrow(
      "older signing key",
    );
    expect(() => checkWalletJwt("broken.jwt", "owner", issuer)).toThrow("could not be read");
    expect(() =>
      checkWalletJwt(token(undefined, { aud: ["authenticated"] }), "owner", issuer),
    ).not.toThrow();
  });
  it("never displays provider messages or token-shaped codes", () => {
    const secret = token();
    expect(walletAuthFailure({ code: secret, message: secret })).not.toContain(secret);
    expect(walletAuthFailure({ privyErrorCode: "invalid_custom_jwt", message: secret })).toContain(
      "invalid_custom_jwt",
    );
    expect(walletAuthFailure(new Error(secret))).not.toContain(secret);
  });
  it("maps full network genesis hashes and rejects shortened identities", () => {
    expect(walletChain("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d")).toBe("solana:mainnet");
    expect(walletChain("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")).toBe("solana:devnet");
    expect(() => walletChain("EtWTRABZaYq6iMfeYKouRu166VU2xqa1")).toThrow();
    expect(() => walletChain("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")).toThrow();
  });
});
