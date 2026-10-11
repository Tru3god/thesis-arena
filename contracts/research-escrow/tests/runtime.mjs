import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { getTransactionDecoder } from "@solana/kit";
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
} from "@solana/web3.js";

// Local VM only: all keys and balances below are ephemeral test fixtures.
const source = readFileSync(
  resolve(import.meta.dirname, "../programs/thesis-research-escrow/src/lib.rs"),
  "utf8",
);
const programId = source.match(/declare_id!\(\s*"([^"]+)"\s*\)/)?.[1];
assert(programId, "Missing public program identifier");
const PROGRAM = new PublicKey(programId);
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const build = resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so");
const key = (pubkey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable });
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const disc = (method) => createHash("sha256").update(`global:${method}`).digest().subarray(0, 8);
const ix = (method, keys, data = Buffer.alloc(0)) =>
  new TransactionInstruction({
    programId: PROGRAM,
    keys,
    data: Buffer.concat([disc(method), data]),
  });
function put(svm, pubkey, program, data, executable = false) {
  svm.setAccount({
    address: pubkey.toBase58(),
    programAddress: program.toBase58(),
    lamports: svm.minimumBalanceForRentExemption(BigInt(data.length)),
    data,
    executable,
    space: BigInt(data.length),
  });
}
function tokens(svm, owner, amount = 0n, mint = MINT) {
  const address = Keypair.generate().publicKey;
  const data = Buffer.alloc(165);
  mint.toBuffer().copy(data);
  owner.toBuffer().copy(data, 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  put(svm, address, TOKEN, data);
  return address;
}
function balance(svm, address) {
  const account = svm.getAccount(address.toBase58());
  assert(account.exists);
  return Buffer.from(account.data).readBigUInt64LE(64);
}
function send(svm, instruction, signers, success = true) {
  svm.expireBlockhash();
  const tx = new Transaction({
    feePayer: signers[0].publicKey,
    recentBlockhash: svm.latestBlockhash(),
  }).add(instruction);
  tx.sign(...signers);
  const result = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
  const failed = result instanceof FailedTransactionMetadata;
  if (success && failed)
    throw new Error(`Expected success: ${result.err()}\n${result.meta().logs().join("\n")}`);
  if (!success) assert(failed, "An unauthorized or invalid transaction unexpectedly succeeded");
  return result;
}
function warp(svm, time) {
  const clock = svm.getClock();
  clock.unixTimestamp = BigInt(time);
  svm.setClock(clock);
}
function fixture(joinResearcher = true, winners = 2) {
  const svm = new LiteSVM();
  svm.addProgramFromFile(PROGRAM.toBase58(), build);
  const authority = Keypair.generate(),
    host = Keypair.generate(),
    researcher = Keypair.generate(),
    reviewer = Keypair.generate(),
    gateway = Keypair.generate(),
    treasury = Keypair.generate(),
    attacker = Keypair.generate();
  for (const signer of [authority, host, researcher, reviewer, gateway, treasury, attacker])
    svm.airdrop(signer.publicKey.toBase58(), 10_000_000_000n);
  const [programData] = PublicKey.findProgramAddressSync([PROGRAM.toBuffer()], LOADER);
  const metadata = svm.getAccount(programData.toBase58());
  assert(metadata.exists);
  const bytes = Buffer.from(metadata.data);
  bytes[12] = 1;
  authority.publicKey.toBuffer().copy(bytes, 13);
  svm.setAccount({ ...metadata, data: bytes });
  const mint = Buffer.alloc(82);
  mint.writeBigUInt64LE(1_000_000_000_000n, 36);
  mint[44] = 6;
  mint[45] = 1;
  put(svm, MINT, TOKEN, mint);
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM);
  const init = (signer) =>
    ix(
      "initialize_config",
      [
        key(signer.publicKey, true, true),
        key(PROGRAM),
        key(programData),
        key(config, false, true),
        key(MINT),
        key(SystemProgram.programId),
      ],
      Buffer.concat([
        reviewer.publicKey.toBuffer(),
        gateway.publicKey.toBuffer(),
        treasury.publicKey.toBuffer(),
      ]),
    );
  send(svm, init(attacker), [attacker], false);
  send(svm, init(authority), [authority]);
  const hostTokens = tokens(svm, host.publicKey, 100_000_000n),
    recipientTokens = tokens(svm, researcher.publicKey),
    treasuryTokens = tokens(svm, treasury.publicKey),
    attackerTokens = tokens(svm, attacker.publicKey);
  const request = randomBytes(16),
    terms = Buffer.alloc(32, 2);
  const [escrow] = PublicKey.findProgramAddressSync(
    [Buffer.from("escrow"), host.publicKey.toBuffer(), request],
    PROGRAM,
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), escrow.toBuffer()],
    PROGRAM,
  );
  const [entry] = PublicKey.findProgramAddressSync(
    [Buffer.from("entry"), escrow.toBuffer(), researcher.publicKey.toBuffer()],
    PROGRAM,
  );
  const now = Number(svm.getClock().unixTimestamp),
    deadline = now + 600,
    settleAfter = deadline + 21 * 86400;
  const fund = ix(
    "fund_bounty",
    [
      key(host.publicKey, true, true),
      key(config),
      key(escrow, false, true),
      key(MINT),
      key(hostTokens, false, true),
      key(vault, false, true),
      key(TOKEN),
      key(SystemProgram.programId),
    ],
    Buffer.concat([
      request,
      terms,
      u64(deadline),
      Buffer.from([winners, 0, 0, 0]),
      ...Array.from({ length: winners }, () => u64(100_000_000 / winners)),
    ]),
  );
  const insufficient = new TransactionInstruction({ ...fund, data: Buffer.from(fund.data) });
  insufficient.data.writeBigUInt64LE(51_000_000n, insufficient.data.length - 8);
  send(svm, insufficient, [host], false);
  assert.equal(svm.getAccount(escrow.toBase58()).exists, false);
  assert.equal(balance(svm, hostTokens), 100_000_000n);
  send(svm, fund, [host]);
  assert.equal(balance(svm, vault), 100_000_000n);
  assert.equal(balance(svm, hostTokens), 0n);
  send(svm, fund, [host], false); // PDA identity cannot be funded twice.
  const join = ix(
    "join_bounty",
    [
      key(researcher.publicKey, true, true),
      key(gateway.publicKey, true),
      key(escrow, false, true),
      key(entry, false, true),
      key(SystemProgram.programId),
    ],
    terms,
  );
  if (joinResearcher) {
    const wrongGateway = new TransactionInstruction({ ...join, keys: [...join.keys] });
    wrongGateway.keys[1] = key(attacker.publicKey, true);
    send(svm, wrongGateway, [researcher, attacker], false);
    send(svm, join, [researcher, gateway]);
    send(svm, join, [researcher, gateway], false);
  }
  const submit = ix(
    "submit_research",
    [key(researcher.publicKey, true), key(escrow, false, true), key(entry, false, true)],
    Buffer.alloc(32, 3),
  );
  if (joinResearcher) send(svm, submit, [researcher]);
  return {
    svm,
    authority,
    host,
    researcher,
    reviewer,
    gateway,
    treasury,
    attacker,
    config,
    hostTokens,
    recipientTokens,
    treasuryTokens,
    attackerTokens,
    escrow,
    vault,
    entry,
    deadline,
    settleAfter,
    submit,
  };
}
function propose(f, signer = f.host, slot = 0) {
  return ix(
    "propose_award",
    [key(signer.publicKey, true), key(f.escrow, false, true), key(f.entry)],
    Buffer.from([slot]),
  );
}
function claim(
  f,
  slot = 0,
  recipient = f.researcher.publicKey,
  destination = f.recipientTokens,
  treasury = f.treasury.publicKey,
  feeDestination = f.treasuryTokens,
) {
  return ix(
    "claim_award",
    [
      key(f.escrow, false, true),
      key(f.vault, false, true),
      key(MINT),
      key(recipient),
      key(destination, false, true),
      key(treasury),
      key(feeDestination, false, true),
      key(TOKEN),
    ],
    Buffer.from([slot]),
  );
}
function refund(f) {
  return ix("refund_unawarded", [
    key(f.escrow, false, true),
    key(f.vault, false, true),
    key(MINT),
    key(f.host.publicKey),
    key(f.hostTokens, false, true),
    key(TOKEN),
  ]);
}
{
  const f = fixture();
  const { svm } = f;
  send(
    svm,
    ix("cancel_before_entries", [
      key(f.host.publicKey, true),
      key(f.escrow, false, true),
      key(f.vault, false, true),
      key(MINT),
      key(f.hostTokens, false, true),
      key(TOKEN),
    ]),
    [f.host],
    false,
  );
  warp(svm, f.deadline);
  send(svm, f.submit, [f.researcher], false);
  send(svm, propose(f, f.attacker), [f.attacker], false);
  send(svm, propose(f), [f.host]);
  send(svm, propose(f, f.host, 1), [f.host], false);
  send(svm, claim(f), [f.host], false);
  send(svm, refund(f), [f.host], false);
  warp(svm, f.settleAfter);
  send(svm, claim(f, 0, f.attacker.publicKey, f.attackerTokens), [f.attacker], false);
  send(
    svm,
    claim(f, 0, f.researcher.publicKey, f.recipientTokens, f.attacker.publicKey, f.attackerTokens),
    [f.attacker],
    false,
  );
  const fakeMint = Keypair.generate().publicKey;
  const mintBytes = Buffer.alloc(82);
  mintBytes[44] = 6;
  mintBytes[45] = 1;
  put(svm, fakeMint, TOKEN, mintBytes);
  const wrongMint = claim(f);
  wrongMint.keys[2] = key(fakeMint);
  send(svm, wrongMint, [f.attacker], false);
  const wrongProgram = claim(f);
  wrongProgram.keys[7] = key(SystemProgram.programId);
  send(svm, wrongProgram, [f.attacker], false);
  assert.equal(balance(svm, f.vault), 100_000_000n);
  send(svm, claim(f), [f.attacker]); // Anyone may trigger, but cannot redirect the payout.
  assert.equal(balance(svm, f.recipientTokens), 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), 1_000_000n);
  send(svm, claim(f), [f.host], false);
  send(svm, refund(f), [f.host]);
  send(svm, refund(f), [f.host], false);
  assert.equal(balance(svm, f.hostTokens), 50_000_000n);
  assert.equal(balance(svm, f.vault), 0n);
}
{
  const f = fixture();
  const { svm } = f;
  warp(svm, f.deadline);
  send(svm, propose(f), [f.host]);
  warp(svm, f.deadline + 14 * 86400);
  send(
    svm,
    ix(
      "raise_dispute",
      [key(f.researcher.publicKey, true), key(f.escrow, false, true), key(f.entry, false, true)],
      Buffer.alloc(32, 4),
    ),
    [f.researcher],
  );
  warp(svm, f.settleAfter);
  send(svm, claim(f), [f.host], false);
  send(svm, refund(f), [f.host], false);
  const resolve = (signer) =>
    ix(
      "resolve_dispute",
      [key(signer.publicKey, true), key(f.escrow, false, true)],
      Buffer.alloc(32, 5),
    );
  send(svm, resolve(f.attacker), [f.attacker], false);
  send(svm, resolve(f.reviewer), [f.reviewer]);
  send(svm, claim(f), [f.host]);
  send(svm, refund(f), [f.host]);
  assert.equal(balance(svm, f.vault), 0n);
  assert.equal(balance(svm, f.treasuryTokens), 1_000_000n);
}
{
  const f = fixture(false);
  const { svm } = f;
  const cancel = ix("cancel_before_entries", [
    key(f.host.publicKey, true),
    key(f.escrow, false, true),
    key(f.vault, false, true),
    key(MINT),
    key(f.hostTokens, false, true),
    key(TOKEN),
  ]);
  send(svm, cancel, [f.host]);
  send(svm, cancel, [f.host], false);
  assert.equal(balance(svm, f.hostTokens), 100_000_000n);
  assert.equal(balance(svm, f.vault), 0n);
  assert.equal(balance(svm, f.treasuryTokens), 0n);
}
{
  const f = fixture();
  const { svm } = f;
  warp(svm, f.deadline);
  send(svm, propose(f), [f.host]);
  warp(svm, f.deadline + 14 * 86400);
  send(
    svm,
    ix(
      "raise_dispute",
      [key(f.researcher.publicKey, true), key(f.escrow, false, true), key(f.entry, false, true)],
      Buffer.alloc(32, 4),
    ),
    [f.researcher],
  );
  const reject = (signer) =>
    ix(
      "reject_award",
      [key(signer.publicKey, true), key(f.escrow, false, true)],
      Buffer.concat([Buffer.from([0]), Buffer.alloc(32, 5)]),
    );
  send(svm, reject(f.attacker), [f.attacker], false);
  send(svm, reject(f.reviewer), [f.reviewer]);
  const review = ix(
    "review_award",
    [key(f.reviewer.publicKey, true), key(f.escrow, false, true), key(f.entry)],
    Buffer.concat([Buffer.from([1]), Buffer.alloc(32, 6)]),
  );
  send(svm, review, [f.reviewer]);
  send(
    svm,
    ix(
      "resolve_dispute",
      [key(f.reviewer.publicKey, true), key(f.escrow, false, true)],
      Buffer.alloc(32, 7),
    ),
    [f.reviewer],
  );
  warp(svm, f.settleAfter);
  send(svm, claim(f, 1), [f.host]);
  send(svm, refund(f), [f.host]);
  assert.equal(balance(svm, f.hostTokens), 50_000_000n);
  assert.equal(balance(svm, f.recipientTokens), 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), 1_000_000n);
}

{
  const f = fixture(true, 50);
  warp(f.svm, f.deadline);
  send(f.svm, propose(f, f.host, 49), [f.host]);
  warp(f.svm, f.settleAfter);
  send(f.svm, claim(f, 50), [f.host], false);
  send(f.svm, claim(f, 49), [f.host]);
  send(f.svm, refund(f), [f.host]);
  assert.equal(balance(f.svm, f.recipientTokens), 1_960_000n);
  assert.equal(balance(f.svm, f.treasuryTokens), 40_000n);
  assert.equal(balance(f.svm, f.hostTokens), 98_000_000n);
  assert.equal(balance(f.svm, f.vault), 0n);
}

{
  const f = fixture();
  const { svm } = f;
  const second = Keypair.generate();
  svm.airdrop(second.publicKey.toBase58(), 10_000_000_000n);
  const secondTokens = tokens(svm, second.publicKey);
  const [secondEntry] = PublicKey.findProgramAddressSync(
    [Buffer.from("entry"), f.escrow.toBuffer(), second.publicKey.toBuffer()],
    PROGRAM,
  );
  send(
    svm,
    ix(
      "join_bounty",
      [
        key(second.publicKey, true, true),
        key(f.gateway.publicKey, true),
        key(f.escrow, false, true),
        key(secondEntry, false, true),
        key(SystemProgram.programId),
      ],
      Buffer.alloc(32, 2),
    ),
    [second, f.gateway],
  );
  send(
    svm,
    ix(
      "submit_research",
      [key(second.publicKey, true), key(f.escrow, false, true), key(secondEntry, false, true)],
      Buffer.alloc(32, 8),
    ),
    [second],
  );
  const impersonate = ix(
    "submit_research",
    [key(f.attacker.publicKey, true), key(f.escrow, false, true), key(secondEntry, false, true)],
    Buffer.alloc(32, 9),
  );
  send(svm, impersonate, [f.attacker], false);
  warp(svm, f.deadline);
  send(svm, propose(f), [f.host]);
  send(
    svm,
    ix(
      "propose_award",
      [key(f.host.publicKey, true), key(f.escrow, false, true), key(secondEntry)],
      Buffer.from([1]),
    ),
    [f.host],
  );
  warp(svm, f.settleAfter);
  send(svm, claim(f, 1, second.publicKey, secondTokens), [f.host]);
  send(svm, claim(f), [f.host]);
  send(svm, refund(f), [f.host]);
  assert.equal(balance(svm, f.recipientTokens), 49_000_000n);
  assert.equal(balance(svm, secondTokens), 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), 2_000_000n);
  assert.equal(balance(svm, f.hostTokens), 0n);
  assert.equal(balance(svm, f.vault), 0n);
}
console.log(
  "Solana VM checks passed: SPL deposits and payouts, 2% awarded-only fees, unused refunds, 50-slot maximum, atomic rollback, signer/mint/recipient binding, disputes, cancellations and replay rejection.",
);
