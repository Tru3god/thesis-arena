// @vitest-environment node
import { checkoutFixture } from "@/test/checkout-fixture";
import { randomUUID } from "node:crypto";
import { Keypair, Transaction } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  assertIntent,
  checkoutConfig,
  expectedOrder,
  signPurchase,
  validateBuyerTransaction,
} from "./checkout.server";
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: vi.fn() } }));
describe("Constrained checkout signing", () => {
  it("fails closed without activation and secrets", () => {
    expect(() => checkoutConfig({})).toThrow(/not enabled/);
    expect(() => checkoutConfig({ THESIS_CHECKOUT_ENABLED: "true" })).toThrow();
  });
  it("binds opaque deterministic commitments to the buyer, edition, offer, deployment and intent", () => {
    const f = checkoutFixture(),
      e = expectedOrder(f.c, f.d, f.key);
    expect(expectedOrder(f.c, f.d, f.key)).toEqual(e);
    expect(JSON.stringify(e)).not.toContain(f.key);
    const changed = structuredClone(f.c);
    changed.intent.offer_id = randomUUID();
    changed.intent.id = randomUUID();
    const next = expectedOrder(changed, f.d, f.key);
    expect(next.buyerCommitment).toBe(e.buyerCommitment);
    expect(next.editionCommitment).toBe(e.editionCommitment);
    expect(next.offerCommitment).not.toBe(e.offerCommitment);
    expect(next.orderNonce).not.toBe(e.orderNonce);
    expect(
      expectedOrder(f.c, { ...f.d, program: Keypair.generate().publicKey.toBase58() }, f.key)
        .buyerCommitment,
    ).not.toBe(e.buyerCommitment);
  });
  it("requires both real signatures and the exact saved transaction message", () => {
    const f = checkoutFixture(),
      e = expectedOrder(f.c, f.d, f.key),
      hash = Keypair.generate().publicKey.toBase58();
    const signed = signPurchase(e, f.d, f.quote, hash, 123);
    f.c.order = { expected: e, order_digest: "a".repeat(64) };
    f.c.authorizations = [
      { blockhash: hash, last_valid_height: 123, signed_transaction: signed.signed_transaction },
    ];
    expect(() => validateBuyerTransaction(signed.signed_transaction, f.c)).toThrow(/differs/);
    signed.tx.partialSign(f.buyer);
    expect(validateBuyerTransaction(signed.tx.serialize().toString("base64"), f.c).height).toBe(
      123,
    );
    const altered = Transaction.from(signed.tx.serialize());
    altered.instructions[0]!.data[140] = 1;
    expect(() =>
      validateBuyerTransaction(
        altered
          .serialize({ requireAllSignatures: false, verifySignatures: false })
          .toString("base64"),
        f.c,
      ),
    ).toThrow();
    const other = Keypair.generate().publicKey.toBase58();
    const different = signPurchase(e, f.d, f.quote, other, 124);
    different.tx.partialSign(f.buyer);
    expect(() =>
      validateBuyerTransaction(different.tx.serialize().toString("base64"), f.c),
    ).toThrow(/differs/);
  });
  it("rejects the wrong quote authority and expired orders", () => {
    const f = checkoutFixture(),
      e = expectedOrder(f.c, f.d, f.key),
      hash = Keypair.generate().publicKey.toBase58();
    expect(() => signPurchase(e, f.d, Keypair.generate(), hash, 1)).toThrow();
    expect(() => signPurchase({ ...e, expiresAt: 1 }, f.d, f.quote, hash, 1)).toThrow();
  });
  it("rejects another user/session and disabled or unaudited deployments", () => {
    const f = checkoutFixture();
    const config = { deploymentId: f.d.id, genesis: f.d.genesisHash } as ReturnType<
      typeof checkoutConfig
    >;
    expect(() => assertIntent(f.c, f.buyerId, f.sessionId, config)).not.toThrow();
    expect(() => assertIntent(f.c, randomUUID(), f.sessionId, config)).toThrow();
    expect(() => assertIntent(f.c, f.buyerId, randomUUID(), config)).toThrow();
    f.c.deployment.ingestion_enabled = false;
    expect(() => assertIntent(f.c, f.buyerId, f.sessionId, config)).toThrow();
    f.c.deployment.ingestion_enabled = true;
    f.c.deployment.audit_reference = null;
    expect(() => assertIntent(f.c, f.buyerId, f.sessionId, config)).toThrow();
  });
});
