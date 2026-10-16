import { createHash } from "node:crypto";
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import bs58 from "bs58";
import { PublicKey, Transaction, TransactionInstruction, SystemProgram } from "@solana/web3.js";
import {
  rpcClient,
  DEVNET_GENESIS,
  DEVNET_USDC,
  TOKEN_PROGRAM,
  verifyProgram,
} from "./devnet-proof.mjs";
import { PROGRAM, AUTHORITY } from "./devnet-status.mjs";
import { decodeBundle, decodeSigner, assertRoles, ROLES } from "./devnet-deploy.mjs";

export const ACTORS = Object.freeze({
  researcherA: "3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n",
  researcherB: "qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3",
  gateway: ROLES.gateway,
});
export const GROSS = Object.freeze([4000000n, 4000000n, 2000000n]);
export const REVIEW = 14 * 86400;
export const APPEAL = 7 * 86400;
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const ZERO = "11111111111111111111111111111111";
const pk = (value) => new PublicKey(value);
const hash = (value) => createHash("sha256").update(value).digest();
export const discriminator = (type, name) => hash(`${type}:${name}`).subarray(0, 8);
export const REQUEST = hash("THESIS:disposable-devnet-acceptance:v1:2026-10-15").subarray(0, 16);
export const SUBMISSIONS = Object.freeze([
  hash("THESIS devnet acceptance research A v1"),
  hash("THESIS devnet acceptance research B v1"),
]);
const key = (pubkey, isSigner = false, isWritable = false) => ({
  pubkey: pk(pubkey),
  isSigner,
  isWritable,
});
const uint64 = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
export class AcceptanceError extends Error {}
export function ensure(condition, message) {
  if (!condition) throw new AcceptanceError(message);
}
export const address = (seeds) => PublicKey.findProgramAddressSync(seeds, pk(PROGRAM));
export const ESCROW = address([
  Buffer.from("escrow"),
  pk(AUTHORITY).toBuffer(),
  REQUEST,
])[0].toBase58();
export const VAULT = address([Buffer.from("vault"), pk(ESCROW).toBuffer()])[0].toBase58();
export const CONFIG = address([Buffer.from("config")])[0].toBase58();
export const entryAddress = (researcher) =>
  address([Buffer.from("entry"), pk(ESCROW).toBuffer(), pk(researcher).toBuffer()])[0].toBase58();
export const tokenAddress = (owner) =>
  PublicKey.findProgramAddressSync(
    [pk(owner).toBuffer(), pk(TOKEN_PROGRAM).toBuffer(), pk(DEVNET_USDC).toBuffer()],
    ATA_PROGRAM,
  )[0].toBase58();
const HOST_TOKENS = tokenAddress(AUTHORITY);
const RECIPIENTS = [ACTORS.researcherA, ACTORS.researcherB];
const TREASURY_TOKENS = tokenAddress(ROLES.treasury);
export function manifest(deadline) {
  return {
    version: 1,
    purpose: "disposable-devnet-acceptance",
    genesis: DEVNET_GENESIS,
    program: PROGRAM,
    mint: DEVNET_USDC,
    host: AUTHORITY,
    request: REQUEST.toString("hex"),
    deadline,
    reviewSeconds: REVIEW,
    appealSeconds: APPEAL,
    feeBps: 200,
    grossSlots: GROSS.map(String),
    intendedWinners: 3,
    expectedResearchers: RECIPIENTS,
    expectedAwardSlots: [0, 1],
    expectedUnusedSlot: 2,
  };
}
export const termsHash = (deadline) => hash(JSON.stringify(manifest(deadline)));
function bytes(account, owner) {
  ensure(
    account &&
      account.owner === owner &&
      !account.executable &&
      Array.isArray(account.data) &&
      account.data[1] === "base64",
    "Unexpected devnet account owner or encoding.",
  );
  return Buffer.from(account.data[0], "base64");
}
export function parseEscrow(account) {
  if (!account) return null;
  const b = bytes(account, PROGRAM);
  ensure(
    b.length >= 271 && b.subarray(0, 8).equals(discriminator("account", "Escrow")),
    "Invalid escrow account layout.",
  );
  const count = b.readUInt32LE(267);
  ensure(
    count >= 1 && count <= 50 && b.length >= 271 + 73 * count,
    "Invalid escrow slot allocation.",
  );
  ensure(
    b.subarray(271 + 73 * count).every((n) => n === 0),
    "Unexpected escrow allocation padding.",
  );
  ensure(
    [262, 263, 264, 265].every((i) => b[i] === 0 || b[i] === 1),
    "Invalid escrow boolean flags.",
  );
  return {
    host: pk(b.subarray(8, 40)).toBase58(),
    reviewer: pk(b.subarray(40, 72)).toBase58(),
    gateway: pk(b.subarray(72, 104)).toBase58(),
    treasury: pk(b.subarray(104, 136)).toBase58(),
    mint: pk(b.subarray(136, 168)).toBase58(),
    request: b.subarray(168, 184),
    terms: b.subarray(184, 216),
    deadline: Number(b.readBigInt64LE(216)),
    reviewUntil: Number(b.readBigInt64LE(224)),
    settleAfter: Number(b.readBigInt64LE(232)),
    feeBps: b.readUInt16LE(240),
    total: b.readBigUInt64LE(242),
    remaining: b.readBigUInt64LE(250),
    entries: b.readUInt32LE(258),
    disputed: !!b[262],
    disputeResolved: !!b[263],
    refunded: !!b[264],
    cancelled: !!b[265],
    bump: b[266],
    slots: Array.from({ length: count }, (_, i) => {
      const o = 271 + 73 * i;
      return {
        gross: b.readBigUInt64LE(o),
        state: b[o + 8],
        researcher: pk(b.subarray(o + 9, o + 41)).toBase58(),
        submission: b.subarray(o + 41, o + 73),
      };
    }),
  };
}
export function validatePool(pool) {
  ensure(
    pool &&
      pool.host === AUTHORITY &&
      pool.mint === DEVNET_USDC &&
      Object.entries(ROLES).every(([name, pub]) => pool[name] === pub),
    "Escrow identities do not match this disposable test.",
  );
  ensure(
    pool.request.equals(REQUEST) && pool.terms.equals(termsHash(pool.deadline)),
    "Escrow immutable terms do not match the test manifest.",
  );
  ensure(
    Number.isSafeInteger(pool.deadline) &&
      pool.reviewUntil === pool.deadline + REVIEW &&
      pool.settleAfter === pool.reviewUntil + APPEAL,
    "Review/appeal windows do not match deployed rules.",
  );
  ensure(
    pool.bump === address([Buffer.from("escrow"), pk(AUTHORITY).toBuffer(), REQUEST])[1],
    "Escrow PDA bump mismatch.",
  );
  ensure(
    pool.feeBps === 200 &&
      pool.total === 10000000n &&
      pool.slots.length === 3 &&
      pool.entries <= 2 &&
      !pool.cancelled,
    "Unexpected fee, budget, entries or cancellation state.",
  );
  let reserved = 0n;
  for (const [i, slot] of pool.slots.entries()) {
    ensure(
      slot.gross === GROSS[i] && [0, 1, 2, 3].includes(slot.state),
      "Slot amount or state changed unexpectedly.",
    );
    if (slot.state === 0 || slot.state === 1) reserved += slot.gross;
    if (slot.state === 1 || slot.state === 2)
      ensure(
        i < 2 && slot.researcher === RECIPIENTS[i] && slot.submission.equals(SUBMISSIONS[i]),
        "Unexpected winner or evidence hash.",
      );
    else
      ensure(
        slot.researcher === ZERO && slot.submission.every((n) => n === 0),
        "Unused slot contains unexpected winner data.",
      );
    if (i < 2) ensure(slot.state !== 3, "An intended award was unexpectedly refunded.");
  }
  ensure(
    pool.remaining === reserved && pool.refunded === (pool.slots[2].state === 3),
    "Escrow remaining funds do not match slot states.",
  );
  return pool;
}
export function tokenAmount(account, owner) {
  if (!account) return 0n;
  const b = bytes(account, TOKEN_PROGRAM);
  ensure(
    b.length === 165 &&
      pk(b.subarray(0, 32)).toBase58() === DEVNET_USDC &&
      pk(b.subarray(32, 64)).toBase58() === owner &&
      b[108] === 1,
    "Unexpected token mint, owner or account state.",
  );
  return b.readBigUInt64LE(64);
}
export function validateEntry(account, researcher, expectedSubmission) {
  if (!account) return false;
  const b = bytes(account, PROGRAM);
  const [, bump] = address([
    Buffer.from("entry"),
    pk(ESCROW).toBuffer(),
    pk(researcher).toBuffer(),
  ]);
  ensure(
    b.length === 105 &&
      b.subarray(0, 8).equals(discriminator("account", "Entry")) &&
      pk(b.subarray(8, 40)).toBase58() === ESCROW &&
      pk(b.subarray(40, 72)).toBase58() === researcher &&
      b[104] === bump,
    "Invalid canonical researcher entry.",
  );
  ensure(
    b.subarray(72, 104).every((n) => n === 0) || b.subarray(72, 104).equals(expectedSubmission),
    "Existing submission hash does not match test evidence.",
  );
  return b.subarray(72, 104).equals(expectedSubmission);
}
export function decodeActors(value) {
  let bundle;
  try {
    bundle = JSON.parse(value);
  } catch {
    throw new AcceptanceError("Configure the disposable acceptance signer secret.");
  }
  ensure(
    bundle && Object.keys(bundle).sort().join() === Object.keys(ACTORS).sort().join(),
    "Acceptance bundle must contain exactly the pinned test actors.",
  );
  return Object.fromEntries(
    Object.entries(ACTORS).map(([name, pub]) => [name, decodeSigner(bundle[name], pub)]),
  );
}
function instruction(method, keys, data = Buffer.alloc(0)) {
  return new TransactionInstruction({
    programId: pk(PROGRAM),
    keys,
    data: Buffer.concat([discriminator("global", method), data]),
  });
}
export function fundInstruction(deadline) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(3);
  return instruction(
    "fund_bounty",
    [
      key(AUTHORITY, true, true),
      key(CONFIG),
      key(ESCROW, false, true),
      key(DEVNET_USDC),
      key(HOST_TOKENS, false, true),
      key(VAULT, false, true),
      key(TOKEN_PROGRAM),
      key(ZERO),
    ],
    Buffer.concat([REQUEST, termsHash(deadline), uint64(deadline), length, ...GROSS.map(uint64)]),
  );
}
export function joinInstruction(researcher, deadline, gateway = ROLES.gateway) {
  return instruction(
    "join_bounty",
    [
      key(researcher, true, true),
      key(gateway, true),
      key(ESCROW, false, true),
      key(entryAddress(researcher), false, true),
      key(ZERO),
    ],
    termsHash(deadline),
  );
}
export function submitInstruction(researcher, submission) {
  return instruction(
    "submit_research",
    [key(researcher, true), key(ESCROW, false, true), key(entryAddress(researcher), false, true)],
    submission,
  );
}
export function proposeInstruction(slot, researcher) {
  return instruction(
    "propose_award",
    [key(AUTHORITY, true), key(ESCROW, false, true), key(entryAddress(researcher))],
    Buffer.from([slot]),
  );
}
export function claimInstruction(slot, recipient = RECIPIENTS[slot]) {
  return instruction(
    "claim_award",
    [
      key(ESCROW, false, true),
      key(VAULT, false, true),
      key(DEVNET_USDC),
      key(recipient),
      key(tokenAddress(recipient), false, true),
      key(ROLES.treasury),
      key(TREASURY_TOKENS, false, true),
      key(TOKEN_PROGRAM),
    ],
    Buffer.from([slot]),
  );
}
export function refundInstruction() {
  return instruction("refund_unawarded", [
    key(ESCROW, false, true),
    key(VAULT, false, true),
    key(DEVNET_USDC),
    key(AUTHORITY),
    key(HOST_TOKENS, false, true),
    key(TOKEN_PROGRAM),
  ]);
}
export function createTokenInstruction(owner) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      key(AUTHORITY, true, true),
      key(tokenAddress(owner), false, true),
      key(owner),
      key(DEVNET_USDC),
      key(ZERO),
      key(TOKEN_PROGRAM),
    ],
    data: Buffer.from([1]),
  });
}
export function transferDeltas(transaction, expected) {
  ensure(transaction?.meta && !transaction.meta.err, "Transaction did not succeed.");
  const keys = transaction.transaction.message.accountKeys;
  const owners = {
    [VAULT]: ESCROW,
    [HOST_TOKENS]: AUTHORITY,
    [TREASURY_TOKENS]: ROLES.treasury,
    ...Object.fromEntries(RECIPIENTS.map((pub) => [tokenAddress(pub), pub])),
  };
  const amount = (list, account, before = false) => {
    const index = keys.indexOf(account);
    ensure(index >= 0, "Receipt omits a required token account.");
    const row = (list ?? []).find((r) => r.accountIndex === index);
    if (!row && before && transaction.meta.preBalances?.[index] === 0) return 0n;
    ensure(
      row &&
        row.owner === owners[account] &&
        row.mint === DEVNET_USDC &&
        row.uiTokenAmount.decimals === 6 &&
        /^\d+$/.test(row.uiTokenAmount.amount),
      "Missing canonical USDC balance evidence.",
    );
    return BigInt(row.uiTokenAmount.amount);
  };
  const deltas = {};
  for (const [account, expectedDelta] of Object.entries(expected)) {
    const delta =
      amount(transaction.meta.postTokenBalances, account) -
      amount(transaction.meta.preTokenBalances, account, true);
    ensure(
      delta === expectedDelta,
      "Finalized USDC transaction deltas do not match the expected transfer.",
    );
    deltas[account] = delta.toString();
  }
  return deltas;
}
export function assertStage(stage, pool, now) {
  ensure(["fund-submit", "propose", "settle"].includes(stage), "Unsupported acceptance stage.");
  if (pool) {
    validatePool(pool);
    ensure(!pool.disputed, "Escrow is disputed; stop for separate devnet review.");
  }
  if (stage === "fund-submit")
    ensure(
      !pool || (now < pool.deadline && pool.slots.every((s) => s.state === 0)),
      "Submission window has closed or awards have started; inspect the existing test instead of creating another deposit.",
    );
  if (stage === "propose")
    ensure(
      pool && now >= pool.deadline && now < pool.reviewUntil && !pool.disputeResolved,
      "Award proposals require the original review window.",
    );
  if (stage === "settle")
    ensure(
      pool && now >= pool.settleAfter,
      "Settlement must wait for the full original review and appeal windows.",
    );
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class TestRun {
  constructor(rpc, host, actors) {
    this.rpc = rpc;
    this.host = host;
    this.actors = actors;
    this.receipts = [];
    this.minSlot = 0;
  }
  async snapshot() {
    const names = [
      ESCROW,
      VAULT,
      HOST_TOKENS,
      ...RECIPIENTS.map(tokenAddress),
      TREASURY_TOKENS,
      ...RECIPIENTS.map(entryAddress),
      CLOCK,
    ];
    const result = await this.rpc("getMultipleAccounts", [
      names,
      { encoding: "base64", commitment: "finalized", minContextSlot: this.minSlot },
    ]);
    this.minSlot = result.context.slot;
    const values = result.value;
    ensure(values.length === names.length, "Incomplete devnet snapshot.");
    const clock = bytes(values[8], "Sysvar1111111111111111111111111111111111111");
    ensure(clock.length === 40, "Invalid clock sysvar.");
    const now = Number(clock.readBigInt64LE(32));
    ensure(Number.isSafeInteger(now), "Invalid on-chain timestamp.");
    const pool = parseEscrow(values[0]);
    if (pool) validatePool(pool);
    const balances = {
      vault: tokenAmount(values[1], ESCROW),
      host: tokenAmount(values[2], AUTHORITY),
      researcherA: tokenAmount(values[3], RECIPIENTS[0]),
      researcherB: tokenAmount(values[4], RECIPIENTS[1]),
      treasury: tokenAmount(values[5], ROLES.treasury),
    };
    if (pool)
      ensure(
        balances.vault === pool.remaining,
        "Vault token balance differs from reserved rewards; stop and inspect.",
      );
    return {
      pool,
      now,
      balances,
      entries: values.slice(6, 8),
      accounts: values,
      slot: this.minSlot,
    };
  }
  async signed(ixs, signers) {
    const result = await this.rpc("getLatestBlockhash", [
      { commitment: "finalized", minContextSlot: this.minSlot },
    ]);
    const tx = new Transaction({
      feePayer: this.host.publicKey,
      recentBlockhash: result.value.blockhash,
    }).add(...ixs);
    tx.sign(...new Map([this.host, ...signers].map((k) => [k.publicKey.toBase58(), k])).values());
    return tx;
  }
  async finalized(signature) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const result = await this.rpc("getSignatureStatuses", [
        [signature],
        { searchTransactionHistory: true },
      ]);
      const status = result.value[0];
      ensure(!status?.err, "Acceptance transaction failed; inspect its public signature.");
      if (status?.confirmationStatus === "finalized") {
        for (let retry = 0; retry < 5; retry++) {
          const record = await this.rpc("getTransaction", [
            signature,
            { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 0 },
          ]);
          if (record) return record;
          await sleep(1000);
        }
        throw new AcceptanceError("Finalized receipt is not yet indexed; inspect before retrying.");
      }
      await sleep(3000);
    }
    throw new AcceptanceError(
      "Transaction finalization is unconfirmed; inspect the public signature before retrying.",
    );
  }
  async send(label, ixs, signers = [], expected = {}) {
    const tx = await this.signed(ixs, signers);
    const simulation = await this.rpc("simulateTransaction", [
      tx.serialize().toString("base64"),
      { encoding: "base64", sigVerify: true, commitment: "finalized" },
    ]);
    ensure(
      !simulation.value.err,
      `Simulation rejected the ${label} transaction; no transaction was submitted.`,
    );
    const signature = bs58.encode(tx.signature);
    const submitted = await this.rpc("sendTransaction", [
      tx.serialize().toString("base64"),
      { encoding: "base64", skipPreflight: false, preflightCommitment: "finalized", maxRetries: 3 },
    ]);
    ensure(submitted === signature, "RPC transaction signature mismatch.");
    console.log(JSON.stringify({ submitted: signature, action: label }));
    const record = await this.finalized(signature);
    ensure(record.transaction.signatures[0] === signature, "Finalized receipt signature mismatch.");
    this.minSlot = Math.max(this.minSlot, record.slot);
    const receipt = {
      action: label,
      signature,
      slot: record.slot,
      tokenDeltas: transferDeltas(record, expected),
    };
    this.receipts.push(receipt);
    return receipt;
  }
  async reject(label, ix, signers = [], expectedCode) {
    const tx = await this.signed([ix], signers);
    const result = await this.rpc("simulateTransaction", [
      tx.serialize().toString("base64"),
      { encoding: "base64", sigVerify: true, commitment: "finalized" },
    ]);
    const error = result.value.err;
    ensure(
      error?.InstructionError?.[1]?.Custom === expectedCode &&
        Number.isInteger(expectedCode) &&
        result.value.logs?.some((line) => line.startsWith(`Program ${PROGRAM} invoke`)),
      `The ${label} safety check did not fail inside the escrow program.`,
    );
    this.receipts.push({
      action: label,
      result: "rejected-by-program-simulation",
      instructionError: error.InstructionError,
    });
  }
  async nativeBalance(owner) {
    return (
      await this.rpc("getBalance", [
        owner,
        { commitment: "finalized", minContextSlot: this.minSlot },
      ])
    ).value;
  }
  async ensureTokenAccounts(snapshot) {
    const owners = [...RECIPIENTS, ROLES.treasury];
    const instructions = owners
      .filter((_, i) => !snapshot.accounts[3 + i])
      .map(createTokenInstruction);
    if (instructions.length) await this.send("create-test-token-accounts", instructions);
  }
  async historyReceipt(method, expected, slot) {
    const rows = await this.rpc("getSignaturesForAddress", [
      ESCROW,
      { limit: 50 },
      { commitment: "finalized", minContextSlot: this.minSlot },
    ]);
    for (const row of rows) {
      if (row.err) continue;
      const tx = await this.rpc("getTransaction", [
        row.signature,
        { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]);
      if (!tx || tx.meta?.err) continue;
      const match = tx.transaction.message.instructions.some((ix) => {
        if (tx.transaction.message.accountKeys[ix.programIdIndex] !== PROGRAM) return false;
        const b = Buffer.from(bs58.decode(ix.data));
        return (
          b.subarray(0, 8).equals(discriminator("global", method)) &&
          (slot === undefined || b[8] === slot)
        );
      });
      if (match) {
        const tokenDeltas = transferDeltas(tx, expected);
        const receipt = { action: method, signature: row.signature, slot: tx.slot, tokenDeltas };
        this.receipts.push(receipt);
        return receipt;
      }
    }
    throw new AcceptanceError(
      "Required finalized transfer receipt is unavailable; state alone is not sufficient evidence.",
    );
  }
  async fundSubmit() {
    let s = await this.snapshot();
    assertStage("fund-submit", s.pool, s.now);
    if (!s.pool) {
      ensure(
        s.balances.host >= 10000000n,
        `Request test USDC from Circle's Solana Devnet faucet for ${AUTHORITY}; at least 10 test USDC is required before any writes.`,
      );
      ensure(
        (await this.nativeBalance(AUTHORITY)) >= 200000000,
        "Test host needs at least 0.2 devnet SOL for this bounded test.",
      );
      await this.ensureTokenAccounts(s);
      await this.send("fund-bounty", [fundInstruction(s.now + 3600)], [], {
        [HOST_TOKENS]: -10000000n,
        [VAULT]: 10000000n,
      });
      s = await this.snapshot();
      ensure(s.pool, "Funded escrow is missing.");
    }
    await this.historyReceipt("fund_bounty", { [HOST_TOKENS]: -10000000n, [VAULT]: 10000000n });
    for (const [i, name] of ["researcherA", "researcherB"].entries()) {
      s = await this.snapshot();
      assertStage("fund-submit", s.pool, s.now);
      const researcher = ACTORS[name];
      const signer = this.actors[name];
      if (!s.entries[i]) {
        const balance = await this.nativeBalance(researcher);
        ensure(
          Number.isSafeInteger(balance) && balance >= 0,
          "Invalid test researcher SOL balance.",
        );
        if (balance < 10000000)
          await this.send(`researcher-${i}-test-sol`, [
            SystemProgram.transfer({
              fromPubkey: this.host.publicKey,
              toPubkey: pk(researcher),
              lamports: 10000000 - balance,
            }),
          ]);
        await this.reject(
          `researcher-${i}-wrong-gateway`,
          joinInstruction(researcher, s.pool.deadline, AUTHORITY),
          [signer],
          2012,
        );
        await this.send(
          `researcher-${i}-join`,
          [joinInstruction(researcher, s.pool.deadline)],
          [signer, this.actors.gateway],
        );
        s = await this.snapshot();
      }
      const submitted = validateEntry(s.entries[i], researcher, SUBMISSIONS[i]);
      await this.reject(
        `researcher-${i}-duplicate-entry`,
        joinInstruction(researcher, s.pool.deadline),
        [signer, this.actors.gateway],
        0,
      );
      if (!submitted)
        await this.send(
          `researcher-${i}-submit`,
          [submitInstruction(researcher, SUBMISSIONS[i])],
          [signer],
        );
    }
    s = await this.snapshot();
    ensure(
      s.pool.entries === 2 &&
        s.entries.every((entry, i) => validateEntry(entry, RECIPIENTS[i], SUBMISSIONS[i])),
      "Both actual research submissions must be verified.",
    );
    await this.reject("duplicate-funding", fundInstruction(s.pool.deadline), [], 0);
    await this.reject("claim-before-settlement", claimInstruction(0), [], 6014);
    await this.reject("refund-before-settlement", refundInstruction(), [], 6014);
    return { status: "funded-and-submitted", ...s };
  }
  async propose() {
    let s = await this.snapshot();
    assertStage("propose", s.pool, s.now);
    ensure(s.pool.entries === 2, "Both researchers must have entered.");
    for (const [i, researcher] of RECIPIENTS.entries()) {
      ensure(
        validateEntry(s.entries[i], researcher, SUBMISSIONS[i]),
        "Verified submission is missing.",
      );
      if (s.pool.slots[i].state === 0)
        await this.send(`propose-${i}`, [proposeInstruction(i, researcher)]);
      s = await this.snapshot();
    }
    ensure(
      s.pool.slots[0].state === 1 && s.pool.slots[1].state === 1 && s.pool.slots[2].state === 0,
      "Expected two proposed winners and one unused slot.",
    );
    await this.reject("duplicate-winner", proposeInstruction(1, RECIPIENTS[0]), [], 6010);
    await this.reject("claim-before-settlement", claimInstruction(0), [], 6014);
    return { status: "awards-proposed-settlement-pending", ...s };
  }
  async settle() {
    let s = await this.snapshot();
    assertStage("settle", s.pool, s.now);
    ensure(
      s.pool.slots.slice(0, 2).every((slot) => [1, 2].includes(slot.state)),
      "Both expected awards must have been proposed before settlement.",
    );
    for (let i = 0; i < 2; i++) {
      s = await this.snapshot();
      assertStage("settle", s.pool, s.now);
      const expected = {
        [VAULT]: -4000000n,
        [tokenAddress(RECIPIENTS[i])]: 3920000n,
        [TREASURY_TOKENS]: 80000n,
      };
      if (s.pool.slots[i].state === 1) {
        await this.reject(
          `claim-${i}-wrong-recipient`,
          claimInstruction(i, RECIPIENTS[1 - i]),
          [],
          6018,
        );
        await this.send(`claim-${i}`, [claimInstruction(i)], [], expected);
      }
      await this.historyReceipt("claim_award", expected, i);
      await this.reject(`claim-${i}-replay`, claimInstruction(i), [], 6009);
    }
    s = await this.snapshot();
    if (!s.pool.refunded)
      await this.send("refund-unused", [refundInstruction()], [], {
        [VAULT]: -2000000n,
        [HOST_TOKENS]: 2000000n,
      });
    await this.historyReceipt("refund_unawarded", { [VAULT]: -2000000n, [HOST_TOKENS]: 2000000n });
    await this.reject("refund-replay", refundInstruction(), [], 6015);
    await this.historyReceipt("fund_bounty", { [HOST_TOKENS]: -10000000n, [VAULT]: 10000000n });
    s = await this.snapshot();
    ensure(
      s.pool.remaining === 0n &&
        s.balances.vault === 0n &&
        s.pool.slots.map((slot) => slot.state).join() === "2,2,3",
      "Settlement must conserve the complete original budget.",
    );
    return { status: "settlement-verified", ...s };
  }
}
async function main() {
  const stage = process.env.THESIS_ESCROW_ACCEPTANCE_STAGE ?? "inspect";
  ensure(
    ["inspect", "fund-submit", "propose", "settle"].includes(stage),
    "Unsupported acceptance stage.",
  );
  const endpoint = process.env.THESIS_ESCROW_DEVNET_RPC_URL;
  ensure(endpoint, "Configure the private devnet RPC secret.");
  if (stage !== "inspect") {
    ensure(
      process.env.THESIS_ESCROW_ACCEPTANCE_CONFIRM === "TEST_USDC_ONLY",
      "Explicit test-USDC acknowledgement required.",
    );
    ensure(
      process.env.GITHUB_ACTIONS !== "true" ||
        (process.env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
          process.env.GITHUB_REF === "refs/heads/main"),
      "Signed acceptance stages are manual-main-only.",
    );
  }
  const rpc = rpcClient(endpoint);
  const binary = await readFile(
    resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so"),
  );
  const proof = await verifyProgram(rpc, PROGRAM, binary, AUTHORITY);
  assertRoles(proof.configuration);
  let host, actors;
  if (stage !== "inspect") {
    host = decodeBundle(process.env.THESIS_ESCROW_DEVNET_SIGNERS_JSON).authority;
    actors = decodeActors(process.env.THESIS_ESCROW_DEVNET_ACCEPTANCE_SIGNERS_JSON);
  }
  const run = new TestRun(rpc, host, actors);
  let result;
  if (stage === "inspect") result = { status: "inspection-only", ...(await run.snapshot()) };
  else if (stage === "fund-submit") result = await run.fundSubmit();
  else if (stage === "propose") result = await run.propose();
  else result = await run.settle();
  const report = {
    network: "devnet",
    genesis: DEVNET_GENESIS,
    program: PROGRAM,
    binarySha256: proof.binarySha256,
    escrow: ESCROW,
    vault: VAULT,
    mint: DEVNET_USDC,
    host: AUTHORITY,
    stage,
    status: result.status,
    slot: result.slot,
    chainTime: result.now,
    deadline: result.pool?.deadline ?? null,
    reviewUntil: result.pool?.reviewUntil ?? null,
    settleAfter: result.pool?.settleAfter ?? null,
    manifest: result.pool ? manifest(result.pool.deadline) : null,
    termsHash: result.pool?.terms.toString("hex") ?? null,
    remainingAtomic: result.pool?.remaining.toString() ?? null,
    balancesAtomic: Object.fromEntries(
      Object.entries(result.balances).map(([k, v]) => [k, v.toString()]),
    ),
    receipts: run.receipts,
    authorizesLiveFunding: false,
  };
  console.log(JSON.stringify(report, null, 2));
  if (process.env.THESIS_ESCROW_ACCEPTANCE_REPORT)
    await writeFile(
      process.env.THESIS_ESCROW_ACCEPTANCE_REPORT,
      JSON.stringify(report, null, 2) + "\n",
      { mode: 0o600 },
    );
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `## Devnet bounty acceptance\n\nStatus: **${report.status}**\n\nEscrow: \`${ESCROW}\`\n\n${report.deadline ? `Submission deadline: ${new Date(report.deadline * 1000).toISOString()}\n\nReview ends: ${new Date(report.reviewUntil * 1000).toISOString()}\n\nSettlement opens: ${new Date(report.settleAfter * 1000).toISOString()}\n\n` : "No test bounty funded yet. Request Circle test USDC for the disposable host before fund-submit.\n\n"}Stage evidence is in the public JSON receipt artifact. Real-money funding remains disabled; only settlement-verified proves the actual completed payout/refund path.\n`,
    );
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch((error) => {
    console.error(
      error instanceof AcceptanceError
        ? error.message
        : "Devnet acceptance stopped. Inspect public signatures and account state before retrying; no unverified settlement is claimed.",
    );
    process.exitCode = 1;
  });
