// @vitest-environment node
import { generateKeyPairSync, createHash } from "node:crypto";
import {
  createKeyPairFromBytes,
  partiallySignTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  getBase64Encoder,
  getBase64Decoder,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  address,
} from "@solana/kit";
const mocks = vi.hoisted(() => ({ entry: vi.fn() }));
vi.mock("./submission-chain.server", () => ({ readEntry: mocks.entry }));
import {
  eligibleAward,
  buildAwardWire,
  authorizeAwardWire,
  verifyAwardReceipt,
} from "./awards-chain.server";
import type { BountyFunding, BountySubmission, BountyState, BountyAwardProposal } from "./model";
function fixture() {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  const bytes = Buffer.concat([Buffer.from(jwk.d!, "base64url"), Buffer.from(jwk.x!, "base64url")]),
    host = getAddressDecoder().decode(bytes.subarray(32));
  const f = {
    revision: 1,
    network: "solana-devnet",
    genesis: "devnet",
    program_address: "program",
    mint_address: "mint",
    vault_address: "vault",
    manifest: "{}",
    terms_hash: "1".repeat(64),
    gross_slots: [5000000, 5000000],
    settle_after: new Date(Date.now() + 7200000).toISOString(),
    funding_signature: "signature",
    funded_at: new Date().toISOString(),
    chain_slot: 1,
    chain_state: null,
    observed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    request_id: "request",
    user_id: "host-user",
    host_address: host,
    escrow_address: "Fve4G3jTEzZWJQrVJiEoqn1KWKMi1zfH7H9PgLkf21Ko",
    gateway_address: "gateway",
    reviewer_address: "reviewer",
    treasury_address: "treasury",
    deadline: new Date(Date.now() - 60000).toISOString(),
    review_until: new Date(Date.now() + 3600000).toISOString(),
  } as BountyFunding;
  const s = {
    id: "submission",
    request_id: "request",
    user_id: "researcher",
    researcher_address: "qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3",
    content_hash: "2".repeat(64),
    status: "confirmed",
  } as BountySubmission;
  const state: BountyState = {
    remaining: "10000000",
    disputed: false,
    cancelled: false,
    refunded: false,
    slots: [
      { gross: "5000000", state: 0, researcher: "", submission: "" },
      { gross: "5000000", state: 0, researcher: "", submission: "" },
    ],
  };
  mocks.entry.mockResolvedValue({
    entry: address("3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n"),
    hash: s.content_hash,
  });
  const rpc = vi.fn(async (method: string, _p: unknown[]) =>
    method === "getLatestBlockhash"
      ? { value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 200 } }
      : method === "getFeeForMessage"
        ? { value: 5000 }
        : { value: 100000000 },
  );
  return { f, s, state, bytes, rpc, time: Math.floor(Date.now() / 1000) };
}
beforeEach(() => vi.resetAllMocks());
it("builds only the pinned propose_award instruction with a single host signer", async () => {
  const v = fixture(),
    wire = await buildAwardWire(v.rpc, v.f, v.s, v.state, 1, v.time, 100),
    tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire.wire)),
    message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw new Error("Expected v0");
  expect(message.header.numSignerAccounts).toBe(1);
  expect(message.instructions).toHaveLength(1);
  const expected = Buffer.concat([
    createHash("sha256").update("global:propose_award").digest().subarray(0, 8),
    Buffer.from([1]),
  ]);
  expect(Buffer.from(message.instructions[0]!.data!)).toEqual(expected);
  const signed = await partiallySignTransaction([await createKeyPairFromBytes(v.bytes)], tx);
  const row = { unsigned_wire: wire.wire } as BountyAwardProposal;
  const authorized = await authorizeAwardWire(
    row,
    v.f.host_address,
    getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
  );
  expect(authorized.signature).toBeTruthy();
  expect(v.rpc.mock.calls.map((c) => c[0])).not.toContain("sendTransaction");
});
it.each([
  "early",
  "late",
  "dispute",
  "resolved",
  "cancelled",
  "paid",
  "refunded",
  "duplicate",
  "cross-request",
  "unconfirmed",
  "host",
])("rejects ineligible %s proposals", (kind) => {
  const v = fixture();
  let time = v.time;
  if (kind === "early") time = Date.parse(v.f.deadline) / 1000 - 1;
  if (kind === "late") time = Date.parse(v.f.review_until) / 1000;
  if (kind === "dispute") v.state.disputed = true;
  if (kind === "resolved") v.state.reviewLocked = true;
  if (kind === "cancelled") v.state.cancelled = true;
  if (kind === "paid") v.state.slots[0]!.state = 2;
  if (kind === "refunded") v.state.slots[0]!.state = 3;
  if (kind === "duplicate")
    v.state.slots[1] = { ...v.state.slots[1]!, state: 1, researcher: v.s.researcher_address };
  if (kind === "cross-request") v.s.request_id = "other";
  if (kind === "unconfirmed") v.s.status = "submitted";
  if (kind === "host") v.s.user_id = v.f.user_id;
  expect(() => eligibleAward(v.f, v.s, v.state, 0, time)).toThrow();
});
it("rejects stale research versions before preparing any message", async () => {
  const v = fixture();
  mocks.entry.mockResolvedValue({ entry: v.f.escrow_address, hash: "3".repeat(64) });
  await expect(buildAwardWire(v.rpc, v.f, v.s, v.state, 0, v.time, 100)).rejects.toThrow(
    "latest confirmed",
  );
  expect(v.rpc).not.toHaveBeenCalled();
});
it("does not sign or accept an unsigned/altered host message", async () => {
  const v = fixture(),
    wire = await buildAwardWire(v.rpc, v.f, v.s, v.state, 0, v.time, 100),
    row = { unsigned_wire: wire.wire } as BountyAwardProposal;
  await expect(authorizeAwardWire(row, v.f.host_address, wire.wire)).rejects.toThrow();
  const other = await buildAwardWire(v.rpc, v.f, v.s, v.state, 1, v.time, 100),
    tx = getTransactionDecoder().decode(getBase64Encoder().encode(other.wire)),
    signed = await partiallySignTransaction([await createKeyPairFromBytes(v.bytes)], tx);
  await expect(
    authorizeAwardWire(
      row,
      v.f.host_address,
      getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    ),
  ).rejects.toThrow();
});
it("requires a successful finalized exact receipt and matching research hash", async () => {
  const v = fixture(),
    wire = await buildAwardWire(v.rpc, v.f, v.s, v.state, 0, v.time, 100),
    tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire.wire)),
    signed = await partiallySignTransaction([await createKeyPairFromBytes(v.bytes)], tx),
    row = {
      unsigned_wire: wire.wire,
      researcher_address: v.s.researcher_address,
      content_hash: v.s.content_hash,
    } as BountyAwardProposal,
    authorized = await authorizeAwardWire(
      row,
      v.f.host_address,
      getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    );
  row.signed_wire = authorized.wire;
  row.signature = authorized.signature;
  const rpc = vi.fn().mockResolvedValue({
    slot: 101,
    blockTime: v.time,
    transaction: [row.signed_wire, "base64"],
    meta: { err: null },
  });
  await expect(verifyAwardReceipt(rpc, v.f, row)).resolves.toMatchObject({ slot: 101 });
  mocks.entry.mockResolvedValue({ hash: "0".repeat(64) });
  await expect(verifyAwardReceipt(rpc, v.f, row)).rejects.toThrow();
});
