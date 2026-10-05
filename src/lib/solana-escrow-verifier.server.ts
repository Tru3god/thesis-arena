/** Read-only verification. No public route, signing key, settlement RPC or deployment activation. */
import { Connection, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { splitResearchPayment } from "./escrow-accounting";
import {
  addresses,
  commitment,
  digest,
  discriminator,
  orderDigest,
  purchaseInstruction,
  TOKEN_PROGRAM,
} from "./solana-escrow-protocol.server";
import type { PurchaseAccounts, PurchaseOrder } from "./solana-escrow-protocol.server";

export interface EscrowDeployment {
  id: string;
  genesisHash: string;
  chainDomain: string;
  program: string;
  mint: string;
  treasury: string;
  quoteAuthority: string;
}
/** Must be loaded from an authenticated, wallet-proven immutable SERVER purchase intent. */
export interface ExpectedPurchase extends PurchaseOrder {
  offerId: string;
  buyerId: string;
  payer: string;
  creator: string;
  payerSource: string;
  authorizedBlockhashes?: string[];
}
export type ReceiptRpc = Pick<
  Connection,
  | "getGenesisHash"
  | "getSignatureStatuses"
  | "getParsedTransaction"
  | "getMultipleAccountsInfoAndContext"
  | "getBlock"
>;

export function configuredReceiptRpc(url: string) {
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))
  ) {
    throw new Error("Receipt RPC must use HTTPS or a loopback validator");
  }
  if (parsed.username || parsed.password)
    throw new Error("Use backend RPC configuration without URL user credentials");
  return new Connection(url, { commitment: "finalized" });
}
function requireFact(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Escrow verification failed: ${message}`);
}
function safeInteger(value: bigint) {
  requireFact(value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER), "integer out of bounds");
  return Number(value);
}
const pubkeyAt = (data: Buffer, offset: number) =>
  new PublicKey(data.subarray(offset, offset + 32));
function tokenAmount(data: Buffer, mint: PublicKey, owner: PublicKey) {
  requireFact(
    data.length === 165 && pubkeyAt(data, 0).equals(mint) && pubkeyAt(data, 32).equals(owner),
    "vault token identity",
  );
  requireFact(
    data[108] === 1 &&
      data.readUInt32LE(72) === 0 &&
      data.readUInt32LE(109) === 0 &&
      data.readUInt32LE(129) === 0,
    "vault token permissions",
  );
  return data.readBigUInt64LE(64);
}

export async function verifySolanaReceipt(
  rpc: ReceiptRpc,
  deployment: EscrowDeployment,
  expected: ExpectedPurchase,
  signature: string,
) {
  requireFact(bs58.decode(signature).length === 64, "invalid signature");
  requireFact((await rpc.getGenesisHash()) === deployment.genesisHash, "wrong network");
  const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }))
    .value[0];
  requireFact(
    status?.confirmationStatus === "finalized" && status.err === null,
    "transaction is not finalized and successful",
  );
  const tx = await rpc.getParsedTransaction(signature, {
    commitment: "finalized",
    maxSupportedTransactionVersion: 0,
  });
  requireFact(
    tx?.meta &&
      tx.meta.err === null &&
      tx.slot === status.slot &&
      tx.transaction.signatures[0] === signature,
    "missing or failed transaction",
  );
  if (expected.authorizedBlockhashes)
    requireFact(
      expected.authorizedBlockhashes.includes(tx.transaction.message.recentBlockhash),
      "transaction was not authorized for this checkout",
    );
  const accounts: PurchaseAccounts = {
    program: new PublicKey(deployment.program),
    quoteAuthority: new PublicKey(deployment.quoteAuthority),
    payer: new PublicKey(expected.payer),
    creator: new PublicKey(expected.creator),
    mint: new PublicKey(deployment.mint),
    payerSource: new PublicKey(expected.payerSource),
  };
  requireFact(!accounts.creator.equals(accounts.payer), "self purchase");
  const treasury = new PublicKey(deployment.treasury);
  const canonical = purchaseInstruction(accounts, expected);
  const pda = addresses(accounts.program, expected);
  const instructions = tx.transaction.message.instructions;
  // Only one purchase and optional compute budget instructions. No same-transaction withdrawal,
  // arbitrary token movement, CPI-only purchase or log-based proof is accepted.
  const computeBudget = new PublicKey("ComputeBudget111111111111111111111111111111");
  requireFact(
    instructions.every(
      (ix) => ix.programId.equals(accounts.program) || ix.programId.equals(computeBudget),
    ),
    "unexpected transaction instruction",
  );
  const matches = instructions
    .map((ix, index) => ({ ix, index }))
    .filter(({ ix }) => ix.programId.equals(accounts.program));
  requireFact(matches.length === 1, "expected exactly one purchase instruction");
  const match = matches[0]!;
  requireFact(
    "data" in match.ix && "accounts" in match.ix,
    "purchase must be decoded from raw instruction bytes",
  );
  requireFact(
    Buffer.from(bs58.decode(match.ix.data)).equals(canonical.data),
    "signed order differs",
  );
  requireFact(
    match.ix.accounts.length === canonical.keys.length &&
      match.ix.accounts.every((key, i) => key.equals(canonical.keys[i]!.pubkey)),
    "purchase accounts differ",
  );
  const keys = tx.transaction.message.accountKeys;
  for (const key of canonical.keys) {
    const actual = keys.find((k) => k.pubkey.equals(key.pubkey));
    requireFact(
      actual && (!key.isSigner || actual.signer) && (!key.isWritable || actual.writable),
      "missing transaction authority or writable account",
    );
  }
  const data = await rpc.getMultipleAccountsInfoAndContext([pda.config, pda.receipt, pda.vault], {
    commitment: "finalized",
    minContextSlot: tx.slot,
  });
  requireFact(data.context.slot >= tx.slot, "stale account response");
  const [config, receipt, vault] = data.value;
  requireFact(
    config && receipt && vault && !config.executable && !receipt.executable && !vault.executable,
    "missing escrow accounts",
  );
  requireFact(
    config.owner.equals(accounts.program) &&
      receipt.owner.equals(accounts.program) &&
      vault.owner.equals(TOKEN_PROGRAM),
    "wrong account owner",
  );
  requireFact(
    config.data.length === 137 &&
      config.data.subarray(0, 8).equals(discriminator("account:EscrowConfig")),
    "invalid configuration layout",
  );
  requireFact(
    pubkeyAt(config.data, 8).equals(accounts.quoteAuthority) &&
      pubkeyAt(config.data, 40).equals(treasury) &&
      pubkeyAt(config.data, 72).equals(accounts.mint),
    "deployment configuration differs",
  );
  requireFact(
    config.data.subarray(104, 136).equals(commitment(deployment.chainDomain)) &&
      config.data[136] === pda.configBump,
    "chain domain/config derivation differs",
  );
  const r = receipt.data;
  requireFact(
    r.length === 348 && r.subarray(0, 8).equals(discriminator("account:PurchaseReceipt")),
    "invalid receipt layout",
  );
  const identities = [pda.config, accounts.payer, accounts.creator, treasury, accounts.mint];
  requireFact(
    identities.every((key, i) => pubkeyAt(r, 8 + i * 32).equals(key)),
    "receipt beneficiaries/asset differ",
  );
  const commitments = [
    expected.buyerCommitment,
    expected.editionCommitment,
    expected.offerCommitment,
    expected.orderNonce,
  ];
  requireFact(
    commitments.every((value, i) =>
      r.subarray(168 + i * 32, 200 + i * 32).equals(commitment(value)),
    ),
    "receipt commitments differ",
  );
  const split = splitResearchPayment(expected.grossAtomic);
  requireFact(
    r.readBigUInt64LE(296) === BigInt(split.grossAtomic) &&
      r.readBigUInt64LE(304) === BigInt(split.creatorAtomic) &&
      r.readBigUInt64LE(312) === BigInt(split.platformAtomic),
    "receipt allocation differs",
  );
  const purchasedAt = safeInteger(r.readBigInt64LE(320));
  requireFact(
    r.readBigInt64LE(328) === BigInt(expected.expiresAt) &&
      purchasedAt < expected.expiresAt &&
      expected.expiresAt - purchasedAt <= 900,
    "receipt expiry differs",
  );
  requireFact(safeInteger(r.readBigUInt64LE(336)) === tx.slot, "purchase slot differs");
  requireFact(
    (r[344] === 0 || r[344] === 1) &&
      (r[345] === 0 || r[345] === 1) &&
      r[346] === pda.receiptBump &&
      r[347] === pda.vaultBump,
    "receipt flags/derivation differ",
  );
  const unclaimed =
    (r[344] === 0 ? BigInt(split.creatorAtomic) : 0n) +
    (r[345] === 0 ? BigInt(split.platformAtomic) : 0n);
  requireFact(
    tokenAmount(vault.data, accounts.mint, pda.receipt) >= unclaimed,
    "vault cannot cover remaining allocations",
  );
  function observed(
    key: PublicKey,
    side: "preTokenBalances" | "postTokenBalances",
    missingZero: boolean,
    owner: PublicKey,
  ) {
    const index = keys.findIndex((k) => k.pubkey.equals(key));
    requireFact(index >= 0, "token account not in transaction");
    const entries = (tx!.meta![side] ?? []).filter((balance) => balance.accountIndex === index);
    if (entries.length === 0 && missingZero) return 0n;
    requireFact(entries.length === 1, "missing or duplicated token balance");
    const balance = entries[0]!;
    requireFact(
      balance.mint === accounts.mint.toBase58() &&
        balance.owner === owner.toBase58() &&
        balance.uiTokenAmount.decimals === 6 &&
        /^(0|[1-9][0-9]*)$/.test(balance.uiTokenAmount.amount),
      "transaction token identity differs",
    );
    return BigInt(balance.uiTokenAmount.amount);
  }
  requireFact(
    observed(pda.vault, "postTokenBalances", false, pda.receipt) -
      observed(pda.vault, "preTokenBalances", true, pda.receipt) ===
      BigInt(split.grossAtomic),
    "vault deposit differs",
  );
  requireFact(
    observed(accounts.payerSource, "preTokenBalances", false, accounts.payer) -
      observed(accounts.payerSource, "postTokenBalances", false, accounts.payer) ===
      BigInt(split.grossAtomic),
    "payer transfer differs",
  );
  const block = await rpc.getBlock(tx.slot, {
    commitment: "finalized",
    transactionDetails: "none",
    rewards: false,
  });
  requireFact(
    block?.blockhash && bs58.decode(block.blockhash).length === 32,
    "finalized block unavailable",
  );
  const orderHash = orderDigest(accounts, expected, deployment.chainDomain, treasury);
  // Exclude mutable claim flags/current vault balance: retries remain identical after withdrawals.
  const evidence = {
    format: "THESIS_SOLANA_RECEIPT_V1",
    genesisHash: deployment.genesisHash,
    program: deployment.program,
    signature,
    ...(expected.authorizedBlockhashes
      ? { recentBlockhash: tx.transaction.message.recentBlockhash }
      : {}),
    instructionIndex: match.index,
    slot: tx.slot,
    blockhash: block.blockhash,
    config: pda.config.toBase58(),
    receipt: pda.receipt.toBase58(),
    vault: pda.vault.toBase58(),
    instructionHex: canonical.data.toString("hex"),
    immutableReceiptHex: r.subarray(0, 344).toString("hex"),
    orderDigest: orderHash,
    grossAtomic: split.grossAtomic,
  };
  const canonicalEvidence = JSON.stringify(evidence);
  return {
    settlement: {
      _deployment_id: deployment.id,
      _offer_id: expected.offerId,
      _buyer_id: expected.buyerId,
      _payer_wallet: expected.payer,
      _transaction_id: signature,
      _event_index: match.index,
      _gross_atomic: split.grossAtomic,
      _escrow_reference: pda.receipt.toBase58(),
      _block_reference: `${tx.slot}:${block.blockhash}`,
      _order_digest: orderHash,
      _proof_digest: digest(canonicalEvidence),
    },
    canonicalEvidence,
  };
}
