import assert from "node:assert/strict";
import { test } from "node:test";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { DEVNET_USDC, TOKEN_PROGRAM } from "./devnet-proof.mjs";
import { PROGRAM, AUTHORITY } from "./devnet-status.mjs";
import { ROLES } from "./devnet-deploy.mjs";
import {
  TestRun,
  ACTORS,
  GROSS,
  REVIEW,
  APPEAL,
  REQUEST,
  SUBMISSIONS,
  ESCROW,
  VAULT,
  discriminator,
  address,
  termsHash,
  manifest,
  parseEscrow,
  validatePool,
  tokenAmount,
  validateEntry,
  entryAddress,
  tokenAddress,
  assertStage,
  decodeActors,
  fundInstruction,
  createTokenInstruction,
  transferDeltas,
} from "./devnet-acceptance.mjs";
const account = (owner, data) => ({
  owner,
  executable: false,
  data: [data.toString("base64"), "base64"],
});
function fixture(states = [0, 0, 0]) {
  const b = Buffer.alloc(3921);
  discriminator("account", "Escrow").copy(b);
  [AUTHORITY, ROLES.reviewer, ROLES.gateway, ROLES.treasury, DEVNET_USDC].forEach((pub, i) =>
    new PublicKey(pub).toBuffer().copy(b, 8 + 32 * i),
  );
  REQUEST.copy(b, 168);
  const deadline = 1800000000;
  termsHash(deadline).copy(b, 184);
  b.writeBigInt64LE(BigInt(deadline), 216);
  b.writeBigInt64LE(BigInt(deadline + REVIEW), 224);
  b.writeBigInt64LE(BigInt(deadline + REVIEW + APPEAL), 232);
  b.writeUInt16LE(200, 240);
  b.writeBigUInt64LE(10000000n, 242);
  b.writeUInt32LE(2, 258);
  b[264] = states[2] === 3 ? 1 : 0;
  b[266] = address([Buffer.from("escrow"), new PublicKey(AUTHORITY).toBuffer(), REQUEST])[1];
  b.writeUInt32LE(3, 267);
  let reserved = 0n;
  states.forEach((state, i) => {
    const o = 271 + 73 * i;
    b.writeBigUInt64LE(GROSS[i], o);
    b[o + 8] = state;
    if (state === 0 || state === 1) reserved += GROSS[i];
    if (state === 1 || state === 2) {
      new PublicKey(i === 0 ? ACTORS.researcherA : ACTORS.researcherB).toBuffer().copy(b, o + 9);
      SUBMISSIONS[i].copy(b, o + 41);
    }
  });
  b.writeBigUInt64LE(reserved, 250);
  return { b, account: account(PROGRAM, b) };
}
test("actual Borsh layout decodes fixed terms, fee and all original timing windows", () => {
  const f = fixture();
  const p = validatePool(parseEscrow(f.account));
  assert.equal(p.deadline, 1800000000);
  assert.equal(p.reviewUntil - p.deadline, REVIEW);
  assert.equal(p.settleAfter - p.reviewUntil, APPEAL);
  assert.deepEqual(
    p.slots.map((s) => s.gross),
    GROSS,
  );
  assert.equal(p.remaining, 10000000n);
});
test("malformed owner, discriminator, slot count, padding and flags are refused", () => {
  const original = fixture();
  assert.throws(() => parseEscrow({ ...original.account, owner: TOKEN_PROGRAM }));
  for (const offset of [0, 267, 3920, 262]) {
    const f = fixture();
    f.b[offset] = 255;
    assert.throws(() => parseEscrow(account(PROGRAM, f.b)));
  }
});
test("term, authority, fee, budget and shortened windows are rejected", () => {
  for (const mutate of [
    (b) => (b[184] ^= 1),
    (b) => (b[8] ^= 1),
    (b) => b.writeUInt16LE(100, 240),
    (b) => b.writeBigUInt64LE(1n, 242),
    (b) => b.writeBigInt64LE(1800000001n, 224),
  ]) {
    const f = fixture();
    mutate(f.b);
    assert.throws(() => validatePool(parseEscrow(account(PROGRAM, f.b))));
  }
});
test("unassigned, proposed and completed states conserve exactly ten test USDC", () => {
  for (const states of [
    [0, 0, 0],
    [1, 1, 0],
    [2, 1, 0],
    [2, 2, 0],
    [2, 2, 3],
  ])
    assert.doesNotThrow(() => validatePool(parseEscrow(fixture(states).account)));
  const f = fixture([2, 2, 3]);
  f.b.writeBigUInt64LE(1n, 250);
  assert.throws(() => validatePool(parseEscrow(account(PROGRAM, f.b))), /remaining/);
});
test("wrong or duplicate winners and altered submission hashes fail validation", () => {
  for (const mutate of [
    (b) => new PublicKey(ACTORS.researcherA).toBuffer().copy(b, 271 + 73 + 9),
    (b) => (b[271 + 41] ^= 1),
  ]) {
    const f = fixture([1, 1, 0]);
    mutate(f.b);
    assert.throws(() => validatePool(parseEscrow(account(PROGRAM, f.b))), /winner/);
  }
});
test("on-chain clock guards stop early proposals, expired submissions and early settlement", () => {
  const p = validatePool(parseEscrow(fixture([1, 1, 0]).account));
  assert.throws(() => assertStage("propose", p, p.deadline - 1));
  assert.doesNotThrow(() => assertStage("propose", p, p.deadline));
  assert.throws(() => assertStage("propose", p, p.reviewUntil));
  assert.throws(() => assertStage("fund-submit", p, p.deadline));
  assert.throws(() => assertStage("settle", p, p.settleAfter - 1));
  assert.doesNotThrow(() => assertStage("settle", p, p.settleAfter));
  assert.throws(() => assertStage("settle", { ...p, disputed: true }, p.settleAfter), /disputed/);
});
test("token balances require the official mint, actual owner and initialized classic account", () => {
  const b = Buffer.alloc(165);
  new PublicKey(DEVNET_USDC).toBuffer().copy(b);
  new PublicKey(ESCROW).toBuffer().copy(b, 32);
  b.writeBigUInt64LE(10000000n, 64);
  b[108] = 1;
  assert.equal(tokenAmount(account(TOKEN_PROGRAM, b), ESCROW), 10000000n);
  assert.throws(() => tokenAmount(account(TOKEN_PROGRAM, b), AUTHORITY));
  b[108] = 2;
  assert.throws(() => tokenAmount(account(TOKEN_PROGRAM, b), ESCROW));
});
test("research entry must bind the canonical escrow, researcher, evidence and bump", () => {
  const b = Buffer.alloc(105);
  discriminator("account", "Entry").copy(b);
  new PublicKey(ESCROW).toBuffer().copy(b, 8);
  new PublicKey(ACTORS.researcherA).toBuffer().copy(b, 40);
  SUBMISSIONS[0].copy(b, 72);
  b[104] = address([
    Buffer.from("entry"),
    new PublicKey(ESCROW).toBuffer(),
    new PublicKey(ACTORS.researcherA).toBuffer(),
  ])[1];
  assert.equal(validateEntry(account(PROGRAM, b), ACTORS.researcherA, SUBMISSIONS[0]), true);
  assert.throws(() => validateEntry(account(PROGRAM, b), ACTORS.researcherB, SUBMISSIONS[1]));
  b[72] ^= 1;
  assert.throws(() => validateEntry(account(PROGRAM, b), ACTORS.researcherA, SUBMISSIONS[0]));
  assert.notEqual(entryAddress(ACTORS.researcherA), entryAddress(ACTORS.researcherB));
});
test("terms include fixed rewards and bind the original deadline", () => {
  assert.equal(manifest(1800000000).intendedWinners, 3);
  assert.equal(manifest(1800000000).feeBps, 200);
  assert.equal(termsHash(1800000000).equals(termsHash(1800000001)), false);
  const ix = fundInstruction(1800000000);
  assert.equal(ix.keys[2].pubkey.toBase58(), ESCROW);
  assert.equal(ix.keys[5].pubkey.toBase58(), VAULT);
  assert.equal(ix.data.readUInt32LE(64), 3);
  assert.deepEqual(
    [68, 76, 84].map((o) => ix.data.readBigUInt64LE(o)),
    GROSS,
  );
});
function receipt(before, after, owner = ESCROW) {
  return {
    transaction: { message: { accountKeys: [VAULT] } },
    meta: {
      err: null,
      preBalances: [before === null ? 0 : 2039280],
      preTokenBalances:
        before === null
          ? []
          : [
              {
                accountIndex: 0,
                mint: DEVNET_USDC,
                owner,
                uiTokenAmount: { amount: String(before), decimals: 6 },
              },
            ],
      postTokenBalances: [
        {
          accountIndex: 0,
          mint: DEVNET_USDC,
          owner,
          uiTokenAmount: { amount: String(after), decimals: 6 },
        },
      ],
    },
  };
}
test("receipt proof handles a newly created vault and verifies exact atomic token movement", () => {
  assert.deepEqual(transferDeltas(receipt(null, 10000000), { [VAULT]: 10000000n }), {
    [VAULT]: "10000000",
  });
  assert.deepEqual(transferDeltas(receipt(10000000, 6000000), { [VAULT]: -4000000n }), {
    [VAULT]: "-4000000",
  });
  assert.throws(() => transferDeltas(receipt(10000000, 6000001), { [VAULT]: -4000000n }));
});
test("missing token history, spoofed ownership and failed transactions cannot prove a payout", () => {
  const f = receipt(null, 10000000);
  f.meta.preBalances[0] = 100;
  assert.throws(() => transferDeltas(f, { [VAULT]: 10000000n }));
  assert.throws(() => transferDeltas(receipt(1, 2, AUTHORITY), { [VAULT]: 1n }));
  const g = receipt(1, 2);
  g.meta.err = { InstructionError: [0, { Custom: 1 }] };
  assert.throws(() => transferDeltas(g, { [VAULT]: 1n }));
});
test("the two actual awards earn 0.16 test USDC; the unused 2 USDC has no fee", () => {
  const paid = GROSS.slice(0, 2);
  const fees = paid.map((n) => (n * 200n) / 10000n);
  assert.equal(
    fees.reduce((a, b) => a + b, 0n),
    160000n,
  );
  assert.deepEqual(
    paid.map((n, i) => n - fees[i]),
    [3920000n, 3920000n],
  );
  assert.equal(paid.reduce((a, b) => a + b, 0n) + GROSS[2], 10000000n);
});
test("associated token creation uses the canonical classic mint and idempotent instruction", () => {
  const ix = createTokenInstruction(ACTORS.researcherA);
  assert.equal(ix.keys[1].pubkey.toBase58(), tokenAddress(ACTORS.researcherA));
  assert.equal(ix.keys[3].pubkey.toBase58(), DEVNET_USDC);
  assert.equal(ix.keys[5].pubkey.toBase58(), TOKEN_PROGRAM);
  assert.equal(ix.data[0], 1);
});
test("acceptance signer decoder rejects missing, extra and production wallet substitutions", () => {
  for (const value of [undefined, "null", "{}", JSON.stringify({ ...ACTORS, other: [] })])
    assert.throws(() => decodeActors(value));
});

test("receipt history uses the two-parameter Solana RPC signature and resumes an existing deposit", async () => {
  const tx = receipt(null, 10000000);
  tx.slot = 456;
  tx.transaction.message.accountKeys.push(PROGRAM);
  tx.transaction.message.instructions = [
    { programIdIndex: 1, accounts: [0], data: bs58.encode(discriminator("global", "fund_bounty")) },
  ];
  const calls = [];
  const rpc = async (method, params) => {
    calls.push(method);
    if (method === "getSignaturesForAddress") {
      assert.deepEqual(params, [
        ESCROW,
        { limit: 50, commitment: "finalized", minContextSlot: 123 },
      ]);
      return [{ signature: "existing-funding-signature", err: null }];
    }
    assert.equal(method, "getTransaction");
    assert.equal(params[0], "existing-funding-signature");
    assert.equal(params[1].commitment, "finalized");
    return tx;
  };
  const run = new TestRun(rpc);
  run.minSlot = 123;
  const proof = await run.historyReceipt("fund_bounty", { [VAULT]: 10000000n });
  assert.deepEqual(calls, ["getSignaturesForAddress", "getTransaction"]);
  assert.equal(proof.signature, "existing-funding-signature");
  assert.equal(proof.tokenDeltas[VAULT], "10000000");
});
