/** Disposable local validator only. Never uses project secrets, real stablecoins or public networks. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAccount,
  createMint,
  getAccount,
  mintTo,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import {
  addresses,
  digest,
  discriminator,
  LOCAL_ESCROW_PROGRAM,
  purchaseInstruction,
  TOKEN_PROGRAM,
  UPGRADEABLE_LOADER,
} from "../src/lib/solana-escrow-protocol.server";
import { signPurchase } from "../src/lib/checkout.server";
import { verifySolanaReceipt } from "../src/lib/solana-escrow-verifier.server";
import type { ExpectedPurchase } from "../src/lib/solana-escrow-verifier.server";

const rpcUrl = "http://127.0.0.1:8899";
const rpc = new Connection(rpcUrl, "confirmed");
const program = Keypair.fromSeed(new Uint8Array(32).fill(7));
assert(program.publicKey.equals(LOCAL_ESCROW_PROGRAM));
const authority = Keypair.generate();
const quote = Keypair.generate();
const payer = Keypair.generate();
const creator = Keypair.generate();
const treasury = Keypair.generate();
const attacker = Keypair.generate();
const directory = mkdtempSync(path.join(tmpdir(), "thesis-local-escrow-"));
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function finalized(signature: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }))
      .value[0];
    if (status?.confirmationStatus === "finalized") {
      assert.equal(status.err, null);
      return;
    }
    await delay(250);
  }
  throw new Error("Local transaction did not finalize");
}
async function send(ix: TransactionInstruction, signers: Keypair[], feePayer = payer) {
  const transaction = new Transaction().add(ix);
  transaction.feePayer = feePayer.publicKey;
  return sendAndConfirmTransaction(
    rpc,
    transaction,
    [feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey))],
    { commitment: "confirmed" },
  );
}
async function rejected(label: string, operation: () => Promise<unknown>) {
  await assert.rejects(operation);
  console.log(`PASS rejected: ${label}`);
}
try {
  for (const wallet of [authority, payer, attacker, creator, treasury]) {
    const signature = await rpc.requestAirdrop(wallet.publicKey, 5_000_000_000);
    await finalized(signature);
  }
  const authorityPath = path.join(directory, "authority.json");
  const programPath = path.join(directory, "program.json");
  const bufferPath = path.join(directory, "buffer.json");
  writeFileSync(bufferPath, JSON.stringify(Array.from(Keypair.generate().secretKey)), {
    mode: 0o600,
  });
  writeFileSync(authorityPath, JSON.stringify(Array.from(authority.secretKey)), { mode: 0o600 });
  writeFileSync(programPath, JSON.stringify(Array.from(program.secretKey)), { mode: 0o600 });
  execFileSync(
    "solana",
    [
      "program",
      "deploy",
      "contracts/solana/target/deploy/thesis_escrow.so",
      "--buffer",
      bufferPath,
      "--program-id",
      programPath,
      "--upgrade-authority",
      authorityPath,
      "--keypair",
      authorityPath,
      "--url",
      rpcUrl,
      "--commitment",
      "confirmed",
    ],
    { stdio: "inherit", timeout: 120_000 },
  );
  const mint = await createMint(rpc, authority, authority.publicKey, null, 6);
  const payerSource = (
    await getOrCreateAssociatedTokenAccount(rpc, authority, mint, payer.publicKey)
  ).address;
  const creatorDestination = await createAccount(rpc, authority, mint, creator.publicKey);
  const treasuryDestination = await createAccount(rpc, authority, mint, treasury.publicKey);
  const attackerDestination = await createAccount(rpc, authority, mint, attacker.publicKey);
  await mintTo(rpc, authority, mint, payerSource, authority, 100_000_000);
  const chainDomain = digest(`THESIS_CHAIN_V1:${await rpc.getGenesisHash()}`);
  const expected: ExpectedPurchase = {
    offerId: "local-offer",
    buyerId: "local-buyer",
    payer: payer.publicKey.toBase58(),
    creator: creator.publicKey.toBase58(),
    payerSource: payerSource.toBase58(),
    buyerCommitment: digest("local-buyer"),
    editionCommitment: digest("local-edition"),
    offerCommitment: digest("local-offer"),
    orderNonce: digest("local-nonce"),
    grossAtomic: "10000001",
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
  const pda = addresses(program.publicKey, expected);
  const [programData] = PublicKey.findProgramAddressSync(
    [program.publicKey.toBuffer()],
    UPGRADEABLE_LOADER,
  );
  const initialization = (wallet: Keypair) =>
    new TransactionInstruction({
      programId: program.publicKey,
      keys: [
        { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: program.publicKey, isSigner: false, isWritable: false },
        { pubkey: programData, isSigner: false, isWritable: false },
        { pubkey: pda.config, isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([
        discriminator("global:initialize"),
        quote.publicKey.toBuffer(),
        treasury.publicKey.toBuffer(),
        Buffer.from(chainDomain, "hex"),
      ]),
    });
  await rejected("unauthorized initialization", () => send(initialization(attacker), [], attacker));
  await send(initialization(authority), [], authority);
  await rejected("configuration replacement", () => send(initialization(authority), [], authority));
  const accounts = {
    program: program.publicKey,
    quoteAuthority: quote.publicKey,
    payer: payer.publicKey,
    creator: creator.publicKey,
    mint,
    payerSource,
  };
  const missingQuote = purchaseInstruction(accounts, expected);
  missingQuote.keys[1]!.isSigner = false;
  await rejected("missing quote authority", () => send(missingQuote, []));
  await rejected("wrong quote authority", () =>
    send(purchaseInstruction({ ...accounts, quoteAuthority: attacker.publicKey }, expected), [
      attacker,
    ]),
  );
  await rejected("expired order", () =>
    send(
      purchaseInstruction(accounts, { ...expected, expiresAt: Math.floor(Date.now() / 1000) - 5 }),
      [quote],
    ),
  );
  await rejected("overlong order", () =>
    send(
      purchaseInstruction(accounts, {
        ...expected,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }),
      [quote],
    ),
  );
  await rejected("wrong source owner", () =>
    send(purchaseInstruction({ ...accounts, payerSource: attackerDestination }, expected), [quote]),
  );
  const otherMint = await createMint(rpc, authority, authority.publicKey, null, 6);
  await rejected("wrong mint", () =>
    send(purchaseInstruction({ ...accounts, mint: otherMint }, expected), [quote]),
  );
  const deployment = {
    id: "local-deployment",
    genesisHash: await rpc.getGenesisHash(),
    chainDomain,
    program: program.publicKey.toBase58(),
    mint: mint.toBase58(),
    treasury: treasury.publicKey.toBase58(),
    quoteAuthority: quote.publicKey.toBase58(),
  };
  const block = await rpc.getLatestBlockhash("finalized");
  const prepared = signPurchase(
    expected,
    deployment,
    quote,
    block.blockhash,
    block.lastValidBlockHeight,
  );
  prepared.tx.partialSign(payer);
  assert(prepared.tx.verifySignatures());
  const purchase = await rpc.sendRawTransaction(prepared.tx.serialize(), { skipPreflight: false });
  console.log(
    "PASS constrained backend co-signing and buyer signature on actual checkout transaction",
  );
  await finalized(purchase);
  assert.equal((await getAccount(rpc, pda.vault)).amount, 10_000_001n);
  assert.equal((await getAccount(rpc, payerSource)).amount, 89_999_999n);
  console.log("PASS actual SPL deposit and persistent receipt");
  const verified = await verifySolanaReceipt(
    rpc,
    deployment,
    { ...expected, authorizedBlockhashes: [block.blockhash] },
    purchase,
  );
  assert.equal(verified.settlement._gross_atomic, "10000001");
  console.log("PASS real finalized RPC receipt verifier");
  // Changed nonce/offer/price cannot create another receipt for the same buyer+edition.
  await rejected("same buyer/edition with a new order", () =>
    send(
      purchaseInstruction(accounts, {
        ...expected,
        orderNonce: digest("another-order"),
        grossAtomic: "20000000",
      }),
      [quote],
    ),
  );
  const claim = (kind: "creator" | "platform", wallet: Keypair, destination: PublicKey) =>
    new TransactionInstruction({
      programId: program.publicKey,
      keys: [
        { pubkey: pda.receipt, isSigner: false, isWritable: true },
        { pubkey: pda.vault, isSigner: false, isWritable: true },
        { pubkey: wallet.publicKey, isSigner: true, isWritable: false },
        { pubkey: destination, isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      ],
      data: discriminator(`global:claim_${kind}`),
    });
  await rejected("attacker creator withdrawal", () =>
    send(claim("creator", attacker, attackerDestination), [attacker]),
  );
  await rejected("creator redirect to another wallet", () =>
    send(claim("creator", creator, attackerDestination), [creator]),
  );
  await rejected("attacker platform withdrawal", () =>
    send(claim("platform", attacker, attackerDestination), [attacker]),
  );
  await send(claim("creator", creator, creatorDestination), [creator]);
  assert.equal((await getAccount(rpc, creatorDestination)).amount, 9_000_001n);
  await rejected("repeated creator withdrawal", () =>
    send(claim("creator", creator, creatorDestination), [creator]),
  );
  const withdrawal = await send(claim("platform", treasury, treasuryDestination), [treasury]);
  await finalized(withdrawal);
  assert.equal((await getAccount(rpc, treasuryDestination)).amount, 1_000_000n);
  assert.equal((await getAccount(rpc, pda.vault)).amount, 0n);
  await rejected("repeated platform withdrawal", () =>
    send(claim("platform", treasury, treasuryDestination), [treasury]),
  );
  assert.deepEqual(
    await verifySolanaReceipt(
      rpc,
      deployment,
      { ...expected, authorizedBlockhashes: [block.blockhash] },
      purchase,
    ),
    verified,
  );
  console.log("PASS fixed-beneficiary 90/10 withdrawals and stable receipt retry");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
