import {
  address,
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
  getAddressEncoder,
} from "@solana/kit";
import { z } from "zod";
import { readEntry } from "./submission-chain.server";
import {
  BOUNTY_PROGRAM,
  type BountyFunding,
  type BountySubmission,
  type BountyState,
  type BountyAwardProposal,
} from "./model";
import type { BountyRpc } from "./chain.server";
function ensure(v: unknown): asserts v {
  if (!v)
    throw new Error("Award proposal could not be verified. Refresh its status before retrying.");
}
export function eligibleAward(
  f: BountyFunding,
  s: BountySubmission,
  state: BountyState,
  slot: number,
  chainTime: number,
) {
  if (
    s.request_id !== f.request_id ||
    s.status !== "confirmed" ||
    s.user_id === f.user_id ||
    [f.host_address, f.gateway_address, f.reviewer_address, f.treasury_address].includes(
      s.researcher_address,
    )
  )
    throw new Error("Choose an eligible confirmed research submission.");
  if (
    state.cancelled ||
    state.disputed ||
    state.reviewLocked ||
    chainTime < Date.parse(f.deadline) / 1000 ||
    chainTime >= Date.parse(f.review_until) / 1000
  )
    throw new Error("Award proposals are available only during the original review window.");
  if (
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot >= state.slots.length ||
    state.slots[slot]!.state > 1
  )
    throw new Error("Choose an available reward slot.");
  if (
    state.slots.some(
      (r, i) =>
        i !== slot && (r.state === 1 || r.state === 2) && r.researcher === s.researcher_address,
    )
  )
    throw new Error("This researcher already has another reward slot.");
}
export async function buildAwardWire(
  rpc: BountyRpc,
  f: BountyFunding,
  s: BountySubmission,
  state: BountyState,
  slot: number,
  chainTime: number,
  minSlot: number,
) {
  eligibleAward(f, s, state, slot, chainTime);
  const entry = await readEntry(rpc, f, s.researcher_address, minSlot);
  if (entry.hash !== s.content_hash)
    throw new Error(
      "This research version is not the current finalized entry. Select the latest confirmed version.",
    );
  const discriminator = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode("global:propose_award")),
    ).slice(0, 8),
    data = new Uint8Array(9);
  data.set(discriminator);
  data[8] = slot;
  const block = z
    .object({ value: z.object({ blockhash: z.string(), lastValidBlockHeight: z.number().int() }) })
    .parse(await rpc("getLatestBlockhash", [{ commitment: "finalized", minContextSlot: minSlot }]));
  const message = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: block.value.blockhash as never,
      lastValidBlockHeight: BigInt(block.value.lastValidBlockHeight),
    },
    setTransactionMessageFeePayer(
      address(f.host_address),
      createTransactionMessage({ version: 0 }),
    ),
  );
  const tx = compileTransaction(
    appendTransactionMessageInstructions(
      [
        {
          programAddress: address(BOUNTY_PROGRAM),
          accounts: [
            { address: address(f.host_address), role: 3 },
            { address: address(f.escrow_address), role: 1 },
            { address: entry.entry, role: 0 },
          ],
          data,
        },
      ],
      message,
    ),
  );
  const fee = z
    .object({ value: z.number().int().nonnegative().nullable() })
    .parse(
      await rpc("getFeeForMessage", [
        getBase64Decoder().decode(tx.messageBytes),
        { commitment: "finalized" },
      ]),
    );
  ensure(fee.value !== null);
  const balance = z
    .object({ value: z.number().int().nonnegative() })
    .parse(await rpc("getBalance", [f.host_address, { commitment: "finalized" }]));
  if (balance.value < fee.value)
    throw new Error("Insufficient devnet SOL for the proposal network fee.");
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(tx)),
    blockhash: block.value.blockhash,
    feeLamports: fee.value,
    expiresAt: new Date(Math.min(Date.now() + 90000, Date.parse(f.review_until))).toISOString(),
  };
}
export async function authorizeAwardWire(row: BountyAwardProposal, host: string, wire: string) {
  ensure(row.unsigned_wire);
  const original = getTransactionDecoder().decode(getBase64Encoder().encode(row.unsigned_wire)),
    signed = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  ensure(
    original.messageBytes.length === signed.messageBytes.length &&
      original.messageBytes.every((b, i) => b === signed.messageBytes[i]),
  );
  const keys = Object.keys(signed.signatures);
  ensure(keys.length === 1 && keys[0] === host);
  const signature = signed.signatures[address(host)];
  ensure(signature);
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(getAddressEncoder().encode(address(host))),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  ensure(
    await crypto.subtle.verify(
      "Ed25519",
      key,
      new Uint8Array(signature),
      new Uint8Array(signed.messageBytes),
    ),
  );
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    signature: getBase58Decoder().decode(signature),
  };
}
export async function verifyAwardReceipt(
  rpc: BountyRpc,
  f: BountyFunding,
  row: BountyAwardProposal,
) {
  ensure(row.signature && row.signed_wire);
  const tx = z
    .object({
      slot: z.number().int().nonnegative(),
      blockTime: z.number().int(),
      transaction: z.tuple([z.string(), z.literal("base64")]),
      meta: z.object({ err: z.null() }),
    })
    .parse(
      await rpc("getTransaction", [
        row.signature,
        { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 },
      ]),
    );
  ensure(
    tx.transaction[0] === row.signed_wire &&
      tx.blockTime >= Date.parse(f.deadline) / 1000 &&
      tx.blockTime < Date.parse(f.review_until) / 1000,
  );
  const entry = await readEntry(rpc, f, row.researcher_address, tx.slot);
  ensure(entry.hash === row.content_hash);
  return {
    signature: row.signature,
    slot: tx.slot,
    confirmedAt: new Date(tx.blockTime * 1000).toISOString(),
  };
}
