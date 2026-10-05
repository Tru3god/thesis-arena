// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Keypair, Transaction, SystemProgram } from "@solana/web3.js";
const auth = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
import { checkedWalletTransaction, externalWalletJwt } from "./embedded-wallet";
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
describe("Supabase wallet identity", () => {
  beforeEach(() => {
    auth.getSession.mockResolvedValue({
      data: { session: { user: { id: "owner" }, access_token: "fresh-jwt" } },
    });
    auth.getUser.mockResolvedValue({ data: { user: { id: "owner", is_anonymous: false } } });
  });
  it("reads a fresh verified token for the same account", async () => {
    expect(await externalWalletJwt("owner")).toBe("fresh-jwt");
  });
  it("rejects a switched account, unverified session, and anonymous user", async () => {
    await expect(externalWalletJwt("other")).rejects.toThrow("Sign in again");
    auth.getUser.mockResolvedValue({ data: { user: { id: "other" } } });
    await expect(externalWalletJwt("owner")).rejects.toThrow();
    auth.getUser.mockResolvedValue({ data: { user: { id: "owner", is_anonymous: true } } });
    await expect(externalWalletJwt("owner")).rejects.toThrow();
  });
});
