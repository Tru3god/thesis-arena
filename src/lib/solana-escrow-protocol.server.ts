/** Canonical v1 wire format. Server/test imports only; contains no signing key or live checkout. */
import { createHash } from "node:crypto";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { splitResearchPayment } from "./escrow-accounting";

export const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const LOCAL_ESCROW_PROGRAM = new PublicKey("GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB");
export const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const discriminator = (name: string) =>
  createHash("sha256").update(name).digest().subarray(0, 8);
export const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
export function commitment(value: string) {
  if (!/^[a-f0-9]{64}$/.test(value) || /^0+$/.test(value)) throw new Error("Invalid commitment");
  return Buffer.from(value, "hex");
}
export interface PurchaseOrder {
  buyerCommitment: string;
  editionCommitment: string;
  offerCommitment: string;
  orderNonce: string;
  grossAtomic: string;
  expiresAt: number;
}
export interface PurchaseAccounts {
  program: PublicKey;
  quoteAuthority: PublicKey;
  payer: PublicKey;
  creator: PublicKey;
  mint: PublicKey;
  payerSource: PublicKey;
}
export function encodeOrder(order: PurchaseOrder) {
  const amount = splitResearchPayment(order.grossAtomic);
  if (!Number.isSafeInteger(order.expiresAt) || order.expiresAt <= 0)
    throw new Error("Invalid expiry");
  const integers = Buffer.alloc(16);
  integers.writeBigUInt64LE(BigInt(amount.grossAtomic));
  integers.writeBigInt64LE(BigInt(order.expiresAt), 8);
  return Buffer.concat([
    commitment(order.buyerCommitment),
    commitment(order.editionCommitment),
    commitment(order.offerCommitment),
    commitment(order.orderNonce),
    integers,
  ]);
}
export function addresses(program: PublicKey, order: PurchaseOrder) {
  const [config, configBump] = PublicKey.findProgramAddressSync([Buffer.from("config")], program);
  const [receipt, receiptBump] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("purchase"),
      config.toBuffer(),
      commitment(order.buyerCommitment),
      commitment(order.editionCommitment),
    ],
    program,
  );
  const [vault, vaultBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), receipt.toBuffer()],
    program,
  );
  return { config, receipt, vault, configBump, receiptBump, vaultBump };
}
export function purchaseInstruction(accounts: PurchaseAccounts, order: PurchaseOrder) {
  const pda = addresses(accounts.program, order);
  const keys = [
    [pda.config, false, false],
    [accounts.quoteAuthority, true, false],
    [accounts.payer, true, true],
    [accounts.creator, false, false],
    [pda.receipt, false, true],
    [pda.vault, false, true],
    [accounts.payerSource, false, true],
    [accounts.mint, false, false],
    [TOKEN_PROGRAM, false, false],
    [SystemProgram.programId, false, false],
  ] as const;
  return new TransactionInstruction({
    programId: accounts.program,
    keys: keys.map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })),
    data: Buffer.concat([discriminator("global:purchase"), encodeOrder(order)]),
  });
}
/** Digest binds chain domain, config, fixed beneficiaries and full canonical order. */
export function orderDigest(
  accounts: PurchaseAccounts,
  order: PurchaseOrder,
  chainDomain: string,
  treasury: PublicKey,
) {
  return digest(
    Buffer.concat([
      Buffer.from("THESIS_SOLANA_ORDER_V1\0"),
      commitment(chainDomain),
      accounts.program.toBuffer(),
      addresses(accounts.program, order).config.toBuffer(),
      accounts.quoteAuthority.toBuffer(),
      accounts.payer.toBuffer(),
      accounts.creator.toBuffer(),
      treasury.toBuffer(),
      accounts.mint.toBuffer(),
      accounts.payerSource.toBuffer(),
      encodeOrder(order),
    ]),
  );
}
