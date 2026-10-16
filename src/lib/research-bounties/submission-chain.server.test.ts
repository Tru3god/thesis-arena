// @vitest-environment node
import { generateKeyPairSync, createHash } from "node:crypto";
import {
  createKeyPairFromBytes,
  getTransactionDecoder,
  getTransactionEncoder,
  getBase64Encoder,
  getBase64Decoder,
  partiallySignTransaction,
  getCompiledTransactionMessageDecoder,
  getAddressEncoder,
  address,
} from "@solana/kit";
import {
  prepareSubmissionWire,
  authorizeSubmissionWire,
  readEntry,
  entryAddress,
  verifySubmissionReceipt,
} from "./submission-chain.server";
import { BOUNTY_PROGRAM, type BountyFunding, type BountySubmission } from "./model";
function actor() {
  const { privateKey } = generateKeyPairSync("ed25519"),
    j = privateKey.export({ format: "jwk" }),
    bytes = Buffer.concat([Buffer.from(j.d!, "base64url"), Buffer.from(j.x!, "base64url")]);
  return { bytes, address: null as unknown as string };
}
import { getAddressDecoder } from "@solana/kit";
async function fixture(existing = false) {
  const researcher = actor(),
    gateway = actor();
  researcher.address = getAddressDecoder().decode(researcher.bytes.subarray(32));
  gateway.address = getAddressDecoder().decode(gateway.bytes.subarray(32));
  const f = {
    escrow_address: "Fve4G3jTEzZWJQrVJiEoqn1KWKMi1zfH7H9PgLkf21Ko",
    gateway_address: gateway.address,
    terms_hash: "1".repeat(64),
    deadline: new Date(Date.now() + 3600000).toISOString(),
  } as BountyFunding;
  const s = {
    id: crypto.randomUUID(),
    researcher_address: researcher.address,
    content_hash: "2".repeat(64),
  } as BountySubmission;
  const [entry, bump] = await entryAddress(f.escrow_address, researcher.address);
  const bytes = Buffer.alloc(105);
  createHash("sha256").update("account:Entry").digest().copy(bytes, 0, 0, 8);
  bytes.set(getAddressEncoder().encode(address(f.escrow_address)), 8);
  bytes.set(researcher.bytes.subarray(32), 40);
  bytes[104] = bump;
  const rpc = vi.fn(async (method: string, _params: unknown[]) => {
    if (method === "getAccountInfo")
      return {
        context: { slot: 100 },
        value: existing
          ? { owner: BOUNTY_PROGRAM, executable: false, data: [bytes.toString("base64"), "base64"] }
          : null,
      };
    if (method === "getLatestBlockhash")
      return {
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 200 },
      };
    if (method === "getFeeForMessage") return { value: 10000 };
    if (method === "getMinimumBalanceForRentExemption") return 2000000;
    if (method === "getBalance") return { value: 100000000 };
    throw new Error("unexpected RPC");
  });
  const wire = await prepareSubmissionWire(rpc, f, s, 99);
  s.unsigned_wire = wire.wire;
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire.wire));
  const signed = await partiallySignTransaction(
    [await createKeyPairFromBytes(researcher.bytes)],
    tx,
  );
  vi.stubEnv("THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR", JSON.stringify([...gateway.bytes]));
  return {
    f,
    s,
    wire,
    signedWire: getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    rpc,
    entry,
    bytes,
  };
}
afterEach(() => vi.unstubAllEnvs());
it("atomically joins and submits with distinct researcher and gateway signatures", async () => {
  const f = await fixture();
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(f.wire.wire));
  const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (m.version !== 0) throw new Error("Expected v0 transaction");
  expect(m.instructions).toHaveLength(2);
  expect(m.header.numSignerAccounts).toBe(2);
  const result = await authorizeSubmissionWire(f.s, f.signedWire, f.f.gateway_address);
  const signed = getTransactionDecoder().decode(getBase64Encoder().encode(result.wire));
  expect(Object.values(signed.signatures).every(Boolean)).toBe(true);
  expect(f.rpc.mock.calls.some((c) => c[0] === "sendTransaction")).toBe(false);
});
it("existing eligible entries only need the researcher signature", async () => {
  const f = await fixture(true);
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(f.wire.wire));
  const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (m.version !== 0) throw new Error("Expected v0 transaction");
  expect(m.instructions).toHaveLength(1);
  expect(m.header.numSignerAccounts).toBe(1);
  vi.stubEnv("THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR", "");
  await expect(
    authorizeSubmissionWire(f.s, f.signedWire, f.f.gateway_address),
  ).resolves.toBeTruthy();
});
it("rejects an unsigned researcher transaction before gateway signing", async () => {
  const f = await fixture();
  await expect(authorizeSubmissionWire(f.s, f.wire.wire, f.f.gateway_address)).rejects.toThrow();
});
it("rejects a different prepared message and mismatched gateway configuration", async () => {
  const f = await fixture();
  f.s.unsigned_wire = (await fixture(true)).wire.wire;
  await expect(authorizeSubmissionWire(f.s, f.signedWire, f.f.gateway_address)).rejects.toThrow();
  const g = await fixture();
  vi.stubEnv("THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR", "[1,2,3]");
  await expect(authorizeSubmissionWire(g.s, g.signedWire, g.f.gateway_address)).rejects.toThrow(
    "not configured",
  );
});
it("validates entry ownership, discriminator, researcher and bump", async () => {
  const f = await fixture(true);
  f.bytes[0] = f.bytes[0]! ^ 1;
  await expect(readEntry(f.rpc, f.f, f.s.researcher_address, 99)).rejects.toThrow();
});
it("confirms only finalized exact signed wire and matching submitted content hash", async () => {
  const f = await fixture(true),
    signed = await authorizeSubmissionWire(f.s, f.signedWire, f.f.gateway_address);
  f.s.signed_wire = signed.wire;
  f.s.signature = signed.signature;
  f.bytes.fill(0x22, 72, 104);
  const rpc = async (m: string, p: unknown[]) =>
    m === "getTransaction"
      ? {
          slot: 99,
          blockTime: Math.floor(Date.now() / 1000),
          transaction: [signed.wire, "base64"],
          meta: { err: null },
        }
      : f.rpc(m, p);
  await expect(verifySubmissionReceipt(rpc, f.f, f.s)).resolves.toMatchObject({ slot: 99 });
  f.bytes[72] = 0;
  await expect(verifySubmissionReceipt(rpc, f.f, f.s)).rejects.toThrow();
});
