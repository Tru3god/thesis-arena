/** Backend only: immutable terms, constrained co-signing, no browser-provided destinations. */
import { createHmac } from "node:crypto";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { walletConfiguration } from "./wallet-proof.server";
import {
  addresses,
  digest,
  discriminator,
  purchaseInstruction,
  TOKEN_PROGRAM,
} from "./solana-escrow-protocol.server";
import { configuredReceiptRpc } from "./solana-escrow-verifier.server";
import type { EscrowDeployment, ExpectedPurchase } from "./solana-escrow-verifier.server";

export type CheckoutRpc =
  | "checkout_context"
  | "checkout_wallet"
  | "save_checkout_order"
  | "save_checkout_authorization"
  | "settle_checkout"
  | "checkout_pending"
  | "save_checkout_submission"
  | "begin_checkout_check";
export async function commerceDb(name: CheckoutRpc, args: Record<string, unknown>) {
  const call = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
    name: CheckoutRpc,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const r = await call(name, args);
  if (r.error)
    throw new Error(
      "Checkout could not complete. Verify your wallet or retry; if you already paid, check the transaction again rather than paying twice.",
    );
  return r.data;
}
const expectedSchema = z.object({
  offerId: z.string().uuid(),
  buyerId: z.string().uuid(),
  payer: z.string(),
  creator: z.string(),
  payerSource: z.string(),
  buyerCommitment: z.string().regex(/^[a-f0-9]{64}$/),
  editionCommitment: z.string().regex(/^[a-f0-9]{64}$/),
  offerCommitment: z.string().regex(/^[a-f0-9]{64}$/),
  orderNonce: z.string().regex(/^[a-f0-9]{64}$/),
  grossAtomic: z.string(),
  expiresAt: z.number().int().positive(),
  deployment: z.object({
    id: z.string().uuid(),
    genesisHash: z.string(),
    chainDomain: z.string(),
    program: z.string(),
    mint: z.string(),
    treasury: z.string(),
    quoteAuthority: z.string(),
  }),
});
export const contextSchema = z.object({
  intent: z.object({
    id: z.string().uuid(),
    buyer_id: z.string().uuid(),
    session_id: z.string().uuid(),
    offer_id: z.string().uuid(),
    version_id: z.string().uuid(),
    deployment_id: z.string().uuid(),
    payer_wallet: z.string(),
    creator_wallet: z.string(),
    gross_atomic: z.string().regex(/^[1-9][0-9]*$/),
    platform_fee_bps: z.literal(1000),
    expires_at: z.string(),
  }),
  deployment: z.object({
    id: z.string().uuid(),
    network: z.literal("solana"),
    chain_reference: z.string(),
    program_address: z.string(),
    ingestion_enabled: z.boolean(),
    source_digest: z.string(),
    audit_reference: z.string().nullable(),
  }),
  asset: z.object({
    id: z.string(),
    network: z.literal("solana"),
    token_address: z.string(),
    symbol: z.string(),
    decimals: z.literal(6),
    enabled: z.boolean(),
  }),
  order: z.object({ expected: expectedSchema, order_digest: z.string() }).nullable(),
  blockhashes: z.array(z.string()),
  authorizations: z
    .array(
      z.object({
        blockhash: z.string(),
        last_valid_height: z.number().int(),
        signed_transaction: z.string(),
      }),
    )
    .default([]),
});
export type CheckoutContext = z.infer<typeof contextSchema>;
export function checkoutConfig(env = process.env) {
  if (env["THESIS_CHECKOUT_ENABLED"] !== "true") throw new Error("Purchases are not enabled yet.");
  const wallet = walletConfiguration(env);
  const deploymentId = z.string().uuid().parse(env["THESIS_ESCROW_DEPLOYMENT_ID"]);
  const key = env["THESIS_SOLANA_QUOTE_SEED"],
    commitmentKey = env["THESIS_CHECKOUT_COMMITMENT_KEY"];
  if (
    !key ||
    !commitmentKey ||
    !/^[a-f0-9]{64}$/.test(key) ||
    !/^[a-f0-9]{64}$/.test(commitmentKey) ||
    key === commitmentKey
  )
    throw new Error("Checkout signing is not configured.");
  const rpcUrl = env["THESIS_SOLANA_RPC_URL"];
  if (!rpcUrl) throw new Error("Checkout network is not configured.");
  const rpc = configuredReceiptRpc(rpcUrl);
  return {
    ...wallet,
    deploymentId,
    rpc,
    quote: Keypair.fromSeed(Buffer.from(key, "hex")),
    commitmentKey,
  };
}
export function assertIntent(
  c: CheckoutContext,
  userId: string,
  sessionId: string,
  config: ReturnType<typeof checkoutConfig>,
) {
  if (
    c.intent.buyer_id !== userId ||
    c.intent.session_id !== sessionId ||
    Date.parse(c.intent.expires_at) <= Date.now()
  )
    throw new Error("Checkout expired or belongs to another session. Start again.");
  if (
    c.intent.deployment_id !== config.deploymentId ||
    c.deployment.id !== config.deploymentId ||
    c.deployment.chain_reference !== config.genesis ||
    !c.deployment.ingestion_enabled ||
    !c.deployment.audit_reference?.trim() ||
    !c.asset.enabled
  )
    throw new Error("This checkout deployment is not enabled.");
}
export async function deploymentFromChain(
  rpc: Connection,
  c: CheckoutContext,
  config: ReturnType<typeof checkoutConfig>,
): Promise<EscrowDeployment> {
  if ((await rpc.getGenesisHash()) !== config.genesis)
    throw new Error("Checkout network identity differs.");
  const program = new PublicKey(c.deployment.program_address);
  const [address] = PublicKey.findProgramAddressSync([Buffer.from("config")], program);
  const [programAccount, account] = await rpc.getMultipleAccountsInfo(
    [program, address],
    "finalized",
  );
  if (
    !programAccount?.executable ||
    !account?.owner.equals(program) ||
    account.data.length !== 137 ||
    !account.data.subarray(0, 8).equals(discriminator("account:EscrowConfig"))
  )
    throw new Error("Escrow program is not configured.");
  const quoteAuthority = new PublicKey(account.data.subarray(8, 40));
  const mint = new PublicKey(account.data.subarray(72, 104));
  if (!quoteAuthority.equals(config.quote.publicKey) || mint.toBase58() !== c.asset.token_address)
    throw new Error("Escrow authority or payment asset differs.");
  const chainDomain = digest(`THESIS_CHAIN_V1:${config.genesis}`);
  if (account.data.subarray(104, 136).toString("hex") !== chainDomain)
    throw new Error("Escrow chain domain differs.");
  const [, bump] = PublicKey.findProgramAddressSync([Buffer.from("config")], program);
  if (account.data[136] !== bump) throw new Error("Escrow config derivation differs.");
  return {
    id: config.deploymentId,
    genesisHash: config.genesis,
    chainDomain,
    program: program.toBase58(),
    quoteAuthority: quoteAuthority.toBase58(),
    mint: mint.toBase58(),
    treasury: new PublicKey(account.data.subarray(40, 72)).toBase58(),
  };
}
export function expectedOrder(c: CheckoutContext, d: EscrowDeployment, key: string) {
  const h = (kind: string, value: string) =>
    createHmac("sha256", Buffer.from(key, "hex"))
      .update(`THESIS_CHECKOUT_V1\0${d.genesisHash}\0${d.program}\0${kind}\0${value}`)
      .digest("hex");
  const payer = new PublicKey(c.intent.payer_wallet),
    mint = new PublicKey(d.mint);
  const [source] = PublicKey.findProgramAddressSync(
    [payer.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()],
    new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
  );
  return expectedSchema.parse({
    offerId: c.intent.offer_id,
    buyerId: c.intent.buyer_id,
    payer: c.intent.payer_wallet,
    creator: c.intent.creator_wallet,
    payerSource: source.toBase58(),
    grossAtomic: c.intent.gross_atomic,
    expiresAt: Math.floor(Date.parse(c.intent.expires_at) / 1000),
    buyerCommitment: h("buyer", c.intent.buyer_id),
    editionCommitment: h("edition", c.intent.version_id),
    offerCommitment: h("offer", c.intent.offer_id),
    orderNonce: h("intent", c.intent.id),
    deployment: d,
  });
}
export function orderAccounts(e: ExpectedPurchase, d: EscrowDeployment) {
  return {
    program: new PublicKey(d.program),
    quoteAuthority: new PublicKey(d.quoteAuthority),
    payer: new PublicKey(e.payer),
    creator: new PublicKey(e.creator),
    mint: new PublicKey(d.mint),
    payerSource: new PublicKey(e.payerSource),
  };
}
export function signPurchase(
  e: ExpectedPurchase,
  d: EscrowDeployment,
  quote: Keypair,
  blockhash: string,
  lastValidBlockHeight: number,
) {
  if (!quote.publicKey.equals(new PublicKey(d.quoteAuthority)) || e.expiresAt <= Date.now() / 1000)
    throw new Error("Quote authority or expiry differs.");
  const tx = new Transaction({
    feePayer: new PublicKey(e.payer),
    blockhash,
    lastValidBlockHeight,
  }).add(purchaseInstruction(orderAccounts(e, d), e));
  tx.partialSign(quote);
  const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: true });
  return { tx, signed_transaction: bytes.toString("base64"), transaction_digest: digest(bytes) };
}
export function validateBuyerTransaction(raw: string, c: CheckoutContext) {
  if (!c.order) throw new Error("Missing checkout order.");
  const tx = Transaction.from(Buffer.from(raw, "base64"));
  const auth = c.authorizations.find((a) => a.blockhash === tx.recentBlockhash);
  if (
    !auth ||
    !tx.verifySignatures() ||
    !tx
      .serializeMessage()
      .equals(Transaction.from(Buffer.from(auth.signed_transaction, "base64")).serializeMessage())
  )
    throw new Error("Signed transaction differs from authorized checkout.");
  return { tx, height: auth.last_valid_height };
}
export async function ensureFunds(rpc: Connection, e: ExpectedPurchase, d: EscrowDeployment) {
  const source = await rpc.getAccountInfo(new PublicKey(e.payerSource), "finalized");
  if (
    !source?.owner.equals(TOKEN_PROGRAM) ||
    source.data.length !== 165 ||
    source.data[108] !== 1 ||
    new PublicKey(source.data.subarray(0, 32)).toBase58() !== d.mint ||
    new PublicKey(source.data.subarray(32, 64)).toBase58() !== e.payer ||
    source.data.readBigUInt64LE(64) < BigInt(e.grossAtomic)
  )
    throw new Error("Your wallet needs enough USDC in its associated token account.");
  if (await rpc.getAccountInfo(addresses(new PublicKey(d.program), e).receipt, "finalized"))
    throw new Error(
      "This edition has a receipt already. Check your previous transaction instead of paying again.",
    );
}
