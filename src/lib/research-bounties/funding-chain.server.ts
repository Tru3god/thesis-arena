import {
  address,
  getAddressDecoder,
  getBase58Encoder,
  getBase64Encoder,
  getBase64Decoder,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
} from "@solana/kit";
import { z } from "zod";
import {
  bountyAddresses,
  fundingInstruction,
  verifyBountyEnvironment,
  type BountyRpc,
} from "./chain.server";
import {
  BOUNTY_GENESIS,
  BOUNTY_MINT,
  BOUNTY_PROGRAM,
  type BountyFunding,
  type BountyFundingTransaction,
} from "./model";
import { authorizeHostWire } from "./signing.server";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const PROGRAM_DATA = "3nmJnmFjcSYeGK1Piph9X8XrpwjsXyttc3AANCBUMmP9";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const account = z.object({
  owner: z.string(),
  executable: z.boolean(),
  lamports: z.number().int().nonnegative(),
  data: z.tuple([z.string(), z.literal("base64")]),
});
const ensure = (v: unknown) => {
  if (!v)
    throw new Error(
      "Devnet funding checks failed. Check the existing funding status before retrying.",
    );
};
export async function fundingSnapshot(rpc: BountyRpc, f: BountyFunding, minSlot = 0) {
  ensure((await rpc("getGenesisHash", [])) === BOUNTY_GENESIS);
  const a = await bountyAddresses(f.host_address, f.request_id);
  const snapshot = z
    .object({
      context: z.object({ slot: z.number().int().nonnegative() }),
      value: z.array(account.nullable()).length(8),
    })
    .parse(
      await rpc("getMultipleAccounts", [
        [
          a.escrow,
          a.vault,
          a.hostTokens,
          a.config,
          BOUNTY_MINT,
          BOUNTY_PROGRAM,
          PROGRAM_DATA,
          CLOCK,
        ],
        { encoding: "base64", commitment: "finalized", minContextSlot: minSlot },
      ]),
    );
  ensure(snapshot.context.slot >= minSlot);
  const [escrow, vault, tokens, config, mint, program, programData, clock] = snapshot.value;
  const time = await verifyBountyEnvironment(f, { config, mint, program, programData, clock });
  return { a, escrow, vault, tokens, time, slot: snapshot.context.slot };
}
/** A single pinned fund_bounty; never an arbitrary transfer or mainnet instruction. */
export async function buildFundingWire(rpc: BountyRpc, f: BountyFunding) {
  const ix = await fundingInstruction(f),
    v = await fundingSnapshot(rpc, f);
  if (v.escrow || v.vault)
    throw new Error(
      "This escrow already exists. Recover its original funding receipt; do not make another deposit.",
    );
  if (v.time >= Date.parse(f.deadline) / 1000)
    throw new Error("The bounty submission deadline has passed.");
  if (!v.tokens || v.tokens.owner !== TOKEN || v.tokens.executable)
    throw new Error("Add devnet test USDC to your Solana wallet before funding this bounty.");
  const b = new Uint8Array(getBase64Encoder().encode(v.tokens.data[0])),
    view = new DataView(b.buffer);
  ensure(b.length === 165);
  const pub = (offset: number) => getAddressDecoder().decode(b.slice(offset, offset + 32));
  ensure(
    pub(0) === BOUNTY_MINT &&
      pub(32) === f.host_address &&
      b[108] === 1 &&
      view.getUint32(72, true) === 0 &&
      view.getUint32(129, true) === 0,
  );
  const total = f.gross_slots.reduce<bigint>((n, g) => n + BigInt(g), 0n);
  if (view.getBigUint64(64, true) < total)
    throw new Error("Insufficient devnet test USDC for this bounty budget.");
  const block = z
    .object({ value: z.object({ blockhash: z.string(), lastValidBlockHeight: z.number().int() }) })
    .parse(await rpc("getLatestBlockhash", [{ commitment: "finalized", minContextSlot: v.slot }]));
  const msg = setTransactionMessageLifetimeUsingBlockhash(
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
          accounts: ix.accounts.map((a, i) => ({
            address: address(a),
            role: i === 0 ? 3 : i === 2 || i === 4 || i === 5 ? 1 : 0,
          })),
          data: getBase58Encoder().encode(ix.data),
        },
      ],
      msg,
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
  const rentFor = async (size: number) =>
    z
      .number()
      .int()
      .nonnegative()
      .parse(await rpc("getMinimumBalanceForRentExemption", [size, { commitment: "finalized" }]));
  const rent = (await rentFor(3921)) + (await rentFor(165));
  const balance = z
    .object({ value: z.number().int().nonnegative() })
    .parse(
      await rpc("getBalance", [
        f.host_address,
        { commitment: "finalized", minContextSlot: v.slot },
      ]),
    );
  if (balance.value < fee.value! + rent)
    throw new Error("Insufficient devnet SOL for the network fee and escrow account rent.");
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(tx)),
    blockhash: block.value.blockhash,
    feeLamports: fee.value!,
    rentLamports: rent,
    expiresAt: new Date(Math.min(Date.now() + 90000, Date.parse(f.deadline))).toISOString(),
  };
}
/** Verify the exact prepared bytes and the original host's real Ed25519 signature. */
export async function authorizeFundingWire(
  row: BountyFundingTransaction,
  host: string,
  wire: string,
) {
  return authorizeHostWire(row, host, wire);
}
