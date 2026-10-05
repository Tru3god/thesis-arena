import { randomBytes, randomUUID } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { contextSchema } from "@/lib/checkout.server";
export function checkoutFixture() {
  const buyer = Keypair.generate(),
    creator = Keypair.generate(),
    quote = Keypair.generate(),
    program = Keypair.generate().publicKey.toBase58(),
    genesis = Keypair.generate().publicKey.toBase58(),
    id = randomUUID(),
    buyerId = randomUUID(),
    sessionId = randomUUID(),
    wallet = buyer.publicKey.toBase58();
  const d = {
    id,
    genesisHash: genesis,
    chainDomain: "a".repeat(64),
    program,
    mint: Keypair.generate().publicKey.toBase58(),
    treasury: Keypair.generate().publicKey.toBase58(),
    quoteAuthority: quote.publicKey.toBase58(),
  };
  const c = contextSchema.parse({
    intent: {
      id: randomUUID(),
      buyer_id: buyerId,
      session_id: sessionId,
      offer_id: randomUUID(),
      version_id: randomUUID(),
      deployment_id: id,
      payer_wallet: wallet,
      creator_wallet: creator.publicKey.toBase58(),
      gross_atomic: "10000001",
      platform_fee_bps: 1000,
      expires_at: new Date(Date.now() + 600000).toISOString(),
    },
    deployment: {
      id,
      network: "solana",
      chain_reference: genesis,
      program_address: program,
      ingestion_enabled: true,
      source_digest: "b".repeat(64),
      audit_reference: "test only",
    },
    asset: {
      id: "test",
      network: "solana",
      token_address: d.mint,
      symbol: "USDC",
      decimals: 6,
      enabled: true,
    },
    order: null,
    blockhashes: [],
    authorizations: [],
  });
  return { c, d, buyer, quote, key: randomBytes(32).toString("hex"), buyerId, sessionId };
}
