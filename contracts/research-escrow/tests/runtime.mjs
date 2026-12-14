import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { getTransactionDecoder } from "@solana/kit";
import {
  GROSS,
  REQUEST,
  SUBMISSIONS,
  termsHash,
  fundInstruction,
  joinInstruction,
  submitInstruction,
  proposeInstruction,
  claimInstruction,
  refundInstruction,
  parseEscrow,
} from "./devnet-acceptance.mjs";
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
const network = process.env.THESIS_ESCROW_VM_NETWORK ?? "devnet";
assert(["devnet", "mainnet"].includes(network), "Unknown VM test network");
const mainnet = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../mainnet.public.json"), "utf8"),
);
const programId =
  network === "mainnet" ? mainnet.program : "AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1";
assert(source.includes(`declare_id!("${programId}")`), "VM identity missing from program source");
assert(programId, "Missing public program identifier");
const PROGRAM = new PublicKey(programId);
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const MINT = new PublicKey(
  network === "mainnet" ? mainnet.usdcMint : "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
);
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
function send(svm, instruction, signers, success = true, expectedCode) {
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
  if (!success) {
    assert(failed, "An unauthorized or invalid transaction unexpectedly succeeded");
    if (expectedCode !== undefined)
      assert(
        result
          .meta()
          .logs()
          .some((line) => line.includes(`custom program error: 0x${expectedCode.toString(16)}`)),
        `Unexpected rejection reason; expected ${expectedCode}: ${result.meta().logs().join("\n")}`,
      );
  }
  return result;
}
function warp(svm, time) {
  const clock = svm.getClock();
  clock.unixTimestamp = BigInt(time);
  svm.setClock(clock);
}
function fixture(joinResearcher = true, winners = 2, acceptancePlan = false) {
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
  const hostTokens = tokens(svm, host.publicKey, acceptancePlan ? 20_000_000n : 100_000_000n),
    recipientTokens = tokens(svm, researcher.publicKey),
    treasuryTokens = tokens(svm, treasury.publicKey),
    attackerTokens = tokens(svm, attacker.publicKey);
  const request = acceptancePlan ? REQUEST : randomBytes(16);
  let terms = Buffer.alloc(32, 2);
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
  if (acceptancePlan) terms = termsHash(deadline);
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
      ...(acceptancePlan
        ? GROSS.map(u64)
        : Array.from({ length: winners }, () => u64(100_000_000 / winners))),
    ]),
  );
  if (acceptancePlan) fund.data = fundInstruction(deadline).data;
  const insufficient = new TransactionInstruction({ ...fund, data: Buffer.from(fund.data) });
  insufficient.data.writeBigUInt64LE(51_000_000n, insufficient.data.length - 8);
  send(svm, insufficient, [host], false);
  assert.equal(svm.getAccount(escrow.toBase58()).exists, false);
  assert.equal(balance(svm, hostTokens), acceptancePlan ? 20_000_000n : 100_000_000n);
  send(svm, fund, [host]);
  assert.equal(balance(svm, vault), acceptancePlan ? 10_000_000n : 100_000_000n);
  assert.equal(balance(svm, hostTokens), acceptancePlan ? 10_000_000n : 0n);
  send(svm, fund, [host], false, 0); // PDA identity cannot be funded twice.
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
    join,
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
  assert.equal(balance(svm, f.recipientTokens), network === "mainnet" ? 49_950_000n : 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), network === "mainnet" ? 50_000n : 1_000_000n);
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
  assert.equal(balance(svm, f.treasuryTokens), network === "mainnet" ? 50_000n : 1_000_000n);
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
  assert.equal(balance(svm, f.recipientTokens), network === "mainnet" ? 49_950_000n : 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), network === "mainnet" ? 50_000n : 1_000_000n);
}

{
  const f = fixture(true, 50);
  warp(f.svm, f.deadline);
  send(f.svm, propose(f, f.host, 49), [f.host]);
  warp(f.svm, f.settleAfter);
  send(f.svm, claim(f, 50), [f.host], false);
  send(f.svm, claim(f, 49), [f.host]);
  send(f.svm, refund(f), [f.host]);
  assert.equal(balance(f.svm, f.recipientTokens), network === "mainnet" ? 1_998_000n : 1_960_000n);
  assert.equal(balance(f.svm, f.treasuryTokens), network === "mainnet" ? 2_000n : 40_000n);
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
  assert.equal(balance(svm, f.recipientTokens), network === "mainnet" ? 49_950_000n : 49_000_000n);
  assert.equal(balance(svm, secondTokens), network === "mainnet" ? 49_950_000n : 49_000_000n);
  assert.equal(balance(svm, f.treasuryTokens), network === "mainnet" ? 100_000n : 2_000_000n);
  assert.equal(balance(svm, f.hostTokens), 0n);
  assert.equal(balance(svm, f.vault), 0n);
}
// Exercise the devnet client data/parser only against the devnet build.
// Wallet/account metas are replaced with this local VM fixture's ephemeral identities only.
if (network === "devnet") {
  const f = fixture(false, 3, true);
  const bind = (client, actual) => new TransactionInstruction({ ...actual, data: client.data });
  const joinClient = bind(joinInstruction(f.researcher.publicKey.toBase58(), f.deadline), f.join);
  const wrongGateway = new TransactionInstruction({ ...joinClient, keys: [...joinClient.keys] });
  wrongGateway.keys[1] = key(f.host.publicKey, true);
  send(f.svm, wrongGateway, [f.researcher, f.host], false, 2012);
  send(f.svm, joinClient, [f.researcher, f.gateway]);
  send(f.svm, joinClient, [f.researcher, f.gateway], false, 0);
  send(
    f.svm,
    bind(submitInstruction(f.researcher.publicKey.toBase58(), SUBMISSIONS[0]), f.submit),
    [f.researcher],
  );
  const second = Keypair.generate();
  f.svm.airdrop(second.publicKey.toBase58(), 1_000_000_000n);
  const secondTokens = tokens(f.svm, second.publicKey);
  const [secondEntry] = PublicKey.findProgramAddressSync(
    [Buffer.from("entry"), f.escrow.toBuffer(), second.publicKey.toBuffer()],
    PROGRAM,
  );
  send(
    f.svm,
    bind(
      joinInstruction(second.publicKey.toBase58(), f.deadline),
      ix("join_bounty", [
        key(second.publicKey, true, true),
        key(f.gateway.publicKey, true),
        key(f.escrow, false, true),
        key(secondEntry, false, true),
        key(SystemProgram.programId),
      ]),
    ),
    [second, f.gateway],
  );
  send(
    f.svm,
    bind(
      submitInstruction(second.publicKey.toBase58(), SUBMISSIONS[1]),
      ix("submit_research", [
        key(second.publicKey, true),
        key(f.escrow, false, true),
        key(secondEntry, false, true),
      ]),
    ),
    [second],
  );
  const decode = () => {
    const a = f.svm.getAccount(f.escrow.toBase58());
    return parseEscrow({
      owner: PROGRAM.toBase58(),
      executable: false,
      data: [Buffer.from(a.data).toString("base64"), "base64"],
    });
  };
  assert.equal(decode().remaining, 10_000_000n);
  assert.equal(decode().entries, 2);
  assert.equal(decode().settleAfter, f.settleAfter);
  assert.deepEqual(
    decode().slots.map((slot) => slot.gross),
    GROSS,
  );
  warp(f.svm, f.deadline);
  send(f.svm, bind(proposeInstruction(0, f.researcher.publicKey.toBase58()), propose(f)), [f.host]);
  send(
    f.svm,
    bind(
      proposeInstruction(1, second.publicKey.toBase58()),
      ix("propose_award", [
        key(f.host.publicKey, true),
        key(f.escrow, false, true),
        key(secondEntry),
      ]),
    ),
    [f.host],
  );
  send(
    f.svm,
    bind(proposeInstruction(1, f.researcher.publicKey.toBase58()), propose(f, f.host, 1)),
    [f.host],
    false,
    6010,
  );
  send(f.svm, bind(claimInstruction(0), claim(f)), [f.host], false, 6014);
  send(f.svm, bind(refundInstruction(), refund(f)), [f.host], false, 6014);
  warp(f.svm, f.settleAfter);
  send(
    f.svm,
    bind(claimInstruction(0), claim(f, 0, second.publicKey, secondTokens)),
    [f.host],
    false,
    6018,
  );
  send(f.svm, bind(claimInstruction(0), claim(f)), [f.host]);
  send(f.svm, bind(claimInstruction(0), claim(f)), [f.host], false, 6009);
  send(f.svm, bind(claimInstruction(1), claim(f, 1, second.publicKey, secondTokens)), [f.host]);
  send(f.svm, bind(refundInstruction(), refund(f)), [f.host]);
  send(f.svm, bind(refundInstruction(), refund(f)), [f.host], false, 6015);
  assert.equal(balance(f.svm, f.recipientTokens), 3_920_000n);
  assert.equal(balance(f.svm, secondTokens), 3_920_000n);
  assert.equal(balance(f.svm, f.treasuryTokens), 160_000n);
  assert.equal(balance(f.svm, f.hostTokens), 12_000_000n);
  assert.equal(balance(f.svm, f.vault), 0n);
  assert.equal(decode().remaining, 0n);
  assert.deepEqual(
    decode().slots.map((slot) => slot.state),
    [2, 2, 3],
  );
}
if (network === "mainnet") {
  const compiled = readFileSync(build);
  writeFileSync(
    resolve(import.meta.dirname, "../target/mainnet-vm-proof.json"),
    JSON.stringify(
      {
        schema: "thesis-escrow-vm-proof-v1",
        completed: true,
        network,
        program: PROGRAM.toBase58(),
        usdcMint: MINT.toBase58(),
        byteLength: compiled.length,
        sha256: createHash("sha256").update(compiled).digest("hex"),
      },
      null,
      2,
    ) + "\n",
  );
}
console.log(
  `Solana ${network} build VM checks passed: SPL deposits and payouts, network-specific awarded-only fees, unused refunds, 50-slot maximum, atomic rollback, signer/mint/recipient binding, disputes, cancellations and replay rejection. Local fixtures only; no network deployment or payment.`,
);
