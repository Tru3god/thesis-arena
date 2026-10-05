// @vitest-environment node
import { generateKeyPairSync, sign } from "node:crypto";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  canonicalWallet,
  verifyWalletProof,
  walletConfiguration,
  walletMessage,
} from "./wallet-proof.server";
import type { WalletChallenge } from "./wallet-proof.server";
function fixture() {
  const pair = generateKeyPairSync("ed25519");
  const publicBytes = pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const config = { origin: "https://thesis.example", genesis: bs58.encode(Buffer.alloc(32, 3)) };
  const c: WalletChallenge = {
    id: "11111111-1111-4111-8111-111111111111",
    user_id: "buyer",
    session_id: "session",
    wallet: bs58.encode(publicBytes),
    network: "solana",
    chain_reference: config.genesis,
    origin: config.origin,
    nonce: "a".repeat(64),
    message: "",
    created_at: "2026-10-05T12:00:00Z",
    expires_at: "2026-10-05T12:05:00Z",
  };
  c.message = walletMessage(c);
  const signature = bs58.encode(sign(null, Buffer.from(c.message), pair.privateKey));
  return { c, signature, config, now: Date.parse("2026-10-05T12:01:00Z") };
}
describe("Wallet ownership verification", () => {
  it("verifies a real Ed25519 signature over the exact domain-bound message", () => {
    const f = fixture();
    expect(verifyWalletProof(f.c, f.signature, f.config, f.now)).toMatch(/^[a-f0-9]{64}$/);
    expect(f.c.message).toContain("It does not authorize payments or withdrawals.");
    expect(canonicalWallet(f.c.wallet).toBase58()).toBe(f.c.wallet);
  });
  it.each(["wallet", "nonce", "id", "origin", "chain_reference"] as const)(
    "rejects a signature replayed with changed %s",
    (field) => {
      const f = fixture();
      const other = fixture();
      f.c[field] = field === "wallet" ? other.c.wallet : `${f.c[field]}x`;
      expect(() => verifyWalletProof(f.c, f.signature, f.config, f.now)).toThrow();
    },
  );
  it("rejects a forged signature even when the attacker rebuilds the message", () => {
    const f = fixture();
    f.c.id = "22222222-2222-4222-8222-222222222222";
    f.c.message = walletMessage(f.c);
    expect(() => verifyWalletProof(f.c, f.signature, f.config, f.now)).toThrow(/signature/);
  });
  it("rejects expired, future and overlong challenges", () => {
    const f = fixture();
    expect(() => verifyWalletProof(f.c, f.signature, f.config, f.now + 300000)).toThrow();
    expect(() => verifyWalletProof(f.c, f.signature, f.config, f.now - 120000)).toThrow();
    f.c.expires_at = "2026-10-05T12:10:00Z";
    f.c.message = walletMessage(f.c);
    expect(() => verifyWalletProof(f.c, f.signature, f.config, f.now)).toThrow();
  });
  it("rejects invalid signatures and unsafe/missing configuration", () => {
    const f = fixture();
    for (const signature of [
      "not-valid-0",
      bs58.encode(Buffer.alloc(63)),
      bs58.encode(Buffer.alloc(64)),
    ])
      expect(() => verifyWalletProof(f.c, signature, f.config, f.now)).toThrow();
    expect(() => walletConfiguration({})).toThrow(/not configured/);
    for (const origin of [
      "http://thesis.example",
      "https://thesis.example/path",
      "https://user:pass@thesis.example",
    ])
      expect(() =>
        walletConfiguration({
          THESIS_WALLET_ORIGIN: origin,
          THESIS_SOLANA_GENESIS_HASH: f.config.genesis,
        }),
      ).toThrow();
    expect(
      walletConfiguration({
        THESIS_WALLET_ORIGIN: f.config.origin,
        THESIS_SOLANA_GENESIS_HASH: f.config.genesis,
      }),
    ).toEqual(f.config);
  });
});
