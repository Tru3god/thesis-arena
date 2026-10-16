import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
  getTransactionDecoder,
  getBase64Encoder,
  getBase64Decoder,
  getBase58Decoder,
  createKeyPairFromBytes,
  partiallySignTransaction,
  type Instruction,
} from "@solana/kit";
import { z } from "zod";
import { BOUNTY_PROGRAM, type BountyFunding, type BountySubmission } from "./model";
import type { BountyRpc } from "./chain.server";
const text = new TextEncoder(),
  pk = (s: string) => new Uint8Array(getAddressEncoder().encode(address(s)));
const fail = () => {
  throw new Error("Research transaction could not be verified. Check its status before retrying.");
};
function ensure(v: unknown): asserts v {
  if (!v) fail();
}
const hex = (s: string) => {
  ensure(/^[0-9a-f]{64}$/.test(s));
  return Uint8Array.from(s.match(/../g)!, (v) => parseInt(v, 16));
};
async function discriminator(name: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", text.encode(name))).slice(0, 8);
}
const cat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
export async function entryAddress(escrow: string, researcher: string) {
  return getProgramDerivedAddress({
    programAddress: address(BOUNTY_PROGRAM),
    seeds: [text.encode("entry"), pk(escrow), pk(researcher)],
  });
}
export async function readEntry(
  rpc: BountyRpc,
  row: BountyFunding,
  researcher: string,
  minSlot: number,
) {
  const [entry, bump] = await entryAddress(row.escrow_address, researcher);
  const result = z
    .object({
      context: z.object({ slot: z.number().int() }),
      value: z
        .object({
          owner: z.string(),
          executable: z.boolean(),
          data: z.tuple([z.string(), z.literal("base64")]),
        })
        .nullable(),
    })
    .parse(
      await rpc("getAccountInfo", [
        entry,
        { encoding: "base64", commitment: "finalized", minContextSlot: minSlot },
      ]),
    );
  ensure(result.context.slot >= minSlot);
  if (!result.value) return { entry, hash: null };
  ensure(result.value.owner === BOUNTY_PROGRAM && !result.value.executable);
  const b = new Uint8Array(getBase64Encoder().encode(result.value.data[0]));
  ensure(b.length === 105);
  const expected = cat(
    cat(await discriminator("account:Entry"), pk(row.escrow_address)),
    pk(researcher),
  );
  ensure(expected.every((v, i) => b[i] === v) && b[104] === bump);
  return {
    entry,
    hash: Array.from(b.slice(72, 104), (v) => v.toString(16).padStart(2, "0")).join(""),
  };
}
export async function prepareSubmissionWire(
  rpc: BountyRpc,
  f: BountyFunding,
  s: BountySubmission,
  minSlot: number,
) {
  const entry = await readEntry(rpc, f, s.researcher_address, minSlot),
    instructions: Instruction[] = [];
  if (entry.hash === null)
    instructions.push({
      programAddress: address(BOUNTY_PROGRAM),
      accounts: [
        { address: address(s.researcher_address), role: 3 },
        { address: address(f.gateway_address), role: 2 },
        { address: address(f.escrow_address), role: 1 },
        { address: entry.entry, role: 1 },
        { address: address("11111111111111111111111111111111"), role: 0 },
      ],
      data: cat(await discriminator("global:join_bounty"), hex(f.terms_hash)),
    });
  instructions.push({
    programAddress: address(BOUNTY_PROGRAM),
    accounts: [
      { address: address(s.researcher_address), role: 2 },
      { address: address(f.escrow_address), role: 1 },
      { address: entry.entry, role: 1 },
    ],
    data: cat(await discriminator("global:submit_research"), hex(s.content_hash)),
  });
  const block = z
    .object({ value: z.object({ blockhash: z.string(), lastValidBlockHeight: z.number().int() }) })
    .parse(await rpc("getLatestBlockhash", [{ commitment: "finalized", minContextSlot: minSlot }]));
  const message = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: block.value.blockhash as never,
      lastValidBlockHeight: BigInt(block.value.lastValidBlockHeight),
    },
    setTransactionMessageFeePayer(
      address(s.researcher_address),
      createTransactionMessage({ version: 0 }),
    ),
  );
  const tx = compileTransaction(appendTransactionMessageInstructions(instructions, message));
  const fee = z
    .object({ value: z.number().int().nonnegative().nullable() })
    .parse(
      await rpc("getFeeForMessage", [
        getBase64Decoder().decode(tx.messageBytes),
        { commitment: "finalized" },
      ]),
    );
  ensure(fee.value !== null);
  const rent =
    entry.hash === null
      ? z
          .number()
          .int()
          .nonnegative()
          .parse(await rpc("getMinimumBalanceForRentExemption", [105, { commitment: "finalized" }]))
      : 0;
  const balance = z
    .object({ value: z.number().int().nonnegative() })
    .parse(await rpc("getBalance", [s.researcher_address, { commitment: "finalized" }]));
  if (balance.value < fee.value + rent)
    throw new Error("Insufficient devnet SOL for the network fee and entry account.");
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(tx)),
    blockhash: block.value.blockhash,
    feeLamports: fee.value,
    rentLamports: rent,
    expiresAt: new Date(Math.min(Date.now() + 90000, Date.parse(f.deadline))).toISOString(),
  };
}
/** Import only the dedicated devnet gateway key; user wallet keys never enter THESIS. */
export async function gatewaySigner(expected: string) {
  try {
    const raw = process.env["THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR"];
    ensure(raw);
    const array = z.array(z.number().int().min(0).max(255)).length(64).parse(JSON.parse(raw));
    const bytes = Uint8Array.from(array);
    ensure(
      new Uint8Array(getAddressEncoder().encode(address(expected))).every(
        (v, i) => bytes[i + 32] === v,
      ),
    );
    try {
      return await createKeyPairFromBytes(bytes);
    } finally {
      bytes.fill(0);
      array.fill(0);
    }
  } catch {
    throw new Error("Devnet research eligibility signing is not configured.");
  }
}
export async function authorizeSubmissionWire(
  s: BountySubmission,
  signedWire: string,
  gateway: string,
) {
  ensure(s.unsigned_wire);
  const original = getTransactionDecoder().decode(getBase64Encoder().encode(s.unsigned_wire));
  const signed = getTransactionDecoder().decode(getBase64Encoder().encode(signedWire));
  ensure(
    original.messageBytes.length === signed.messageBytes.length &&
      original.messageBytes.every((v, i) => signed.messageBytes[i] === v),
  );
  const researcher = address(s.researcher_address),
    signature = signed.signatures[researcher];
  ensure(signature);
  const key = await crypto.subtle.importKey("raw", pk(researcher), { name: "Ed25519" }, false, [
    "verify",
  ]);
  ensure(
    await crypto.subtle.verify(
      "Ed25519",
      key,
      new Uint8Array(signature),
      new Uint8Array(signed.messageBytes),
    ),
  );
  const signedAccounts = Object.keys(original.signatures);
  ensure(
    signedAccounts.includes(researcher) &&
      signedAccounts.every((k) => k === researcher || k === gateway),
  );
  const complete = signedAccounts.includes(gateway)
    ? await partiallySignTransaction([await gatewaySigner(gateway)], signed)
    : signed;
  const sig = complete.signatures[researcher];
  ensure(sig);
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(complete)),
    signature: getBase58Decoder().decode(sig),
  };
}
/** Finalized exact wire/message plus current Entry must attest this content hash. */
export async function verifySubmissionReceipt(
  rpc: BountyRpc,
  f: BountyFunding,
  s: BountySubmission,
) {
  ensure(s.signature && s.signed_wire);
  const tx = z
    .object({
      slot: z.number().int().nonnegative(),
      blockTime: z.number().int(),
      transaction: z.tuple([z.string(), z.literal("base64")]),
      meta: z.object({ err: z.null() }),
    })
    .parse(
      await rpc("getTransaction", [
        s.signature,
        { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 },
      ]),
    );
  const expected = getTransactionDecoder().decode(getBase64Encoder().encode(s.signed_wire));
  const actual = getTransactionDecoder().decode(getBase64Encoder().encode(tx.transaction[0]));
  ensure(
    expected.messageBytes.length === actual.messageBytes.length &&
      expected.messageBytes.every((v, i) => actual.messageBytes[i] === v),
  );
  ensure(
    actual.signatures[address(s.researcher_address)]?.every(
      (v, i) => v === expected.signatures[address(s.researcher_address)]?.[i],
    ),
  );
  ensure(tx.blockTime < Date.parse(f.deadline) / 1000);
  const entry = await readEntry(rpc, f, s.researcher_address, tx.slot);
  ensure(entry.hash === s.content_hash);
  return {
    slot: tx.slot,
    confirmedAt: new Date(tx.blockTime * 1000).toISOString(),
    signature: s.signature,
  };
}
