// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getCompiledTransactionMessageDecoder } from "@solana/kit";
import {
  anchorMemo,
  anchorTransaction,
  snapshotHash,
  validateAnchorSnapshot,
  type AnchorRecord,
} from "./thesis-anchor";
import {
  prepareAnchorTransaction,
  verifyAnchorTransaction,
  verifyAnchorCommitment,
} from "./thesis-anchor-chain.server";
import { BOUNTY_GENESIS } from "./research-bounties/model";
import { MEMO_PROGRAM } from "./wallet/memo-check";
import { ANCHOR_GENESIS, anchorExplorer } from "./thesis-anchor";
async function fixture() {
  const payload = {
    schema: "thesis-proof-v1",
    thesisId: "11111111-1111-4111-8111-111111111111",
    authorId: "22222222-2222-4222-8222-222222222222",
    reasoning: "Original café research\nwith evidence",
    targetPrice: "123.45",
  };
  const text = JSON.stringify(payload);
  const record: AnchorRecord = {
    thesis_id: payload.thesisId,
    author_id: payload.authorId,
    signer: "11111111111111111111111111111112",
    cluster: "devnet",
    schema_version: 1,
    original_matches: true,
    snapshot_text: text,
    content_hash: await snapshotHash(text),
    prepared_at: new Date(Date.now() - 10000).toISOString(),
    signature: null,
    finalized_slot: null,
    block_time: null,
    verified_at: null,
  };
  const signature = "2".repeat(88);
  const tx = {
    slot: 321,
    blockTime: Math.floor(Date.now() / 1000),
    meta: { err: null as unknown, innerInstructions: [] as unknown[] },
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [
          { pubkey: record.signer, signer: true },
          { pubkey: MEMO_PROGRAM, signer: false },
        ],
        instructions: [{ programId: MEMO_PROGRAM, parsed: anchorMemo(record) }],
      },
    },
  };
  const status = { value: [{ err: null as unknown, confirmationStatus: "finalized" }] };
  const rpc = vi.fn(async (method: string) => {
    if (method === "getGenesisHash") return BOUNTY_GENESIS;
    if (method === "getLatestBlockhash")
      return {
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1000 },
      };
    if (method === "getFeeForMessage") return { value: 5000 };
    if (method === "getBalance") return { value: 100000 };
    if (method === "getSignatureStatuses") return status;
    if (method === "getTransaction") return tx;
    throw Error("Unexpected RPC method");
  });
  return { record, rpc, tx, status, signature };
}
it("hashes the exact UTF-8 snapshot and detects text/format changes", async () => {
  const { record } = await fixture();
  await expect(validateAnchorSnapshot(record)).resolves.toBeUndefined();
  await expect(
    validateAnchorSnapshot({ ...record, snapshot_text: record.snapshot_text + "\n" }),
  ).rejects.toThrow("fingerprint");
  expect(await snapshotHash(record.snapshot_text.replace("123.45", "124"))).not.toBe(
    record.content_hash,
  );
  const forged = JSON.stringify({
    ...JSON.parse(record.snapshot_text),
    authorId: crypto.randomUUID(),
  });
  await expect(
    validateAnchorSnapshot({
      ...record,
      snapshot_text: forged,
      content_hash: await snapshotHash(forged),
    }),
  ).rejects.toThrow("identity");
});
it("builds a single exact memo without a transfer and with only the author wallet signing", async () => {
  const { record, rpc } = await fixture(),
    q = await prepareAnchorTransaction(record, rpc);
  const tx = anchorTransaction(q),
    m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (m.version !== 0) throw Error("Expected v0");
  expect(Object.keys(tx.signatures)).toEqual([record.signer]);
  expect(m.instructions).toHaveLength(1);
  expect(m.staticAccounts).toEqual([record.signer, MEMO_PROGRAM]);
  expect(new TextDecoder().decode(m.instructions[0]!.data!)).toBe(anchorMemo(record));
  expect(rpc.mock.calls.map((c) => c[0])).not.toContain("sendTransaction");
});
it("requires a verified devnet before preparation or receipt reads", async () => {
  const { record } = await fixture();
  const rpc = vi.fn(async () => "mainnet");
  await expect(prepareAnchorTransaction(record, rpc)).rejects.toThrow("devnet");
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("leaves a submitted or not-yet-finalized transaction pending", async () => {
  const { record, rpc, status, signature } = await fixture();
  status.value[0]!.confirmationStatus = "confirmed";
  expect(await verifyAnchorTransaction(record, signature, rpc)).toEqual({ status: "pending" });
  expect(rpc.mock.calls.map((c) => c[0])).not.toContain("getTransaction");
});
it("verifies the finalized exact author commitment and records its block time", async () => {
  const { record, rpc, signature, tx } = await fixture();
  expect(await verifyAnchorTransaction(record, signature, rpc)).toEqual({
    status: "verified",
    slot: 321,
    blockTime: new Date(tx.blockTime * 1000).toISOString(),
  });
});
it.each(["wallet", "hash", "id", "program", "extra", "signature", "inner", "old"])(
  "rejects a receipt with changed %s",
  async (change) => {
    const { record, rpc, signature, tx } = await fixture();
    if (change === "wallet") tx.transaction.message.accountKeys[0]!.pubkey = "other";
    if (change === "hash")
      tx.transaction.message.instructions[0]!.parsed = anchorMemo({
        ...record,
        content_hash: "a".repeat(64),
      });
    if (change === "id")
      tx.transaction.message.instructions[0]!.parsed = anchorMemo({
        ...record,
        thesis_id: crypto.randomUUID(),
      });
    if (change === "program") tx.transaction.message.instructions[0]!.programId = record.signer!;
    if (change === "extra")
      tx.transaction.message.instructions.push({ programId: record.signer!, parsed: "transfer" });
    if (change === "signature") tx.transaction.signatures[0] = "3".repeat(88);
    if (change === "inner") tx.meta.innerInstructions.push({ instructions: ["transfer"] });
    if (change === "old") tx.blockTime -= 10000;
    await expect(verifyAnchorTransaction(record, signature, rpc)).rejects.toThrow("does not match");
  },
);
it("refuses tampered saved snapshots before making any RPC request", async () => {
  const { record, rpc, signature } = await fixture();
  await expect(
    verifyAnchorTransaction({ ...record, content_hash: "0".repeat(64) }, signature, rpc),
  ).rejects.toThrow("fingerprint");
  expect(rpc).not.toHaveBeenCalled();
});

it("blocks verification when the current publication differs from the preserved snapshot", async () => {
  const { record, rpc, signature } = await fixture();
  await expect(
    verifyAnchorTransaction({ ...record, original_matches: false }, signature, rpc),
  ).rejects.toThrow("current publication differs");
  expect(rpc).not.toHaveBeenCalled();
});

it("prepares and verifies mainnet only against the mainnet genesis", async () => {
  const { record, rpc, signature } = await fixture();
  const main = { ...record, cluster: "mainnet" as const };
  await expect(prepareAnchorTransaction(main, rpc)).rejects.toThrow("mainnet");
  await expect(verifyAnchorTransaction(main, signature, rpc)).rejects.toThrow("mainnet");
  const mainRpc = vi.fn(async (method: string) =>
    method === "getGenesisHash" ? ANCHOR_GENESIS.mainnet : rpc(method),
  );
  const q = await prepareAnchorTransaction(main, mainRpc);
  expect(q.cluster).toBe("mainnet");
  expect((await verifyAnchorTransaction(main, signature, mainRpc)).status).toBe("verified");
  expect(anchorExplorer("tx", signature, "mainnet")).not.toContain("devnet");
  expect(anchorExplorer("tx", signature, "devnet")).toContain("?cluster=devnet");
});

it("verifies a public paid commitment without receiving protected snapshot bytes", async () => {
  const { record, rpc, signature } = await fixture();
  const { snapshot_text: _text, original_matches: _matches, ...commitment } = record;
  expect((await verifyAnchorCommitment(commitment, signature, rpc)).status).toBe("verified");
  await expect(
    verifyAnchorCommitment({ ...commitment, content_hash: "a".repeat(64) }, signature, rpc),
  ).rejects.toThrow("does not match");
});
