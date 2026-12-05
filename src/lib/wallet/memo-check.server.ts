import { z } from "zod";
import { getBase64Decoder, getBase58Encoder } from "@solana/kit";
import { devnetRpc } from "../research-bounties/rpc.server";
import { BOUNTY_GENESIS } from "../research-bounties/model";
import type { BountyRpc } from "../research-bounties/chain.server";
import { MEMO_PROGRAM, memoCheckTransaction } from "./memo-check";
import { WalletFault } from "./errors";

export const memoCheckRpc = () => devnetRpc("https://api.devnet.solana.com");
async function devnet(rpc: BountyRpc) {
  if ((await rpc("getGenesisHash", [])) !== BOUNTY_GENESIS)
    throw new WalletFault("Wallet check requires Solana devnet.");
}
export async function prepareMemoCheck(owner: string, rpc = memoCheckRpc(), now = Date.now()) {
  await devnet(rpc);
  const block = z
    .object({
      value: z.object({
        blockhash: z.string(),
        lastValidBlockHeight: z.number().int().nonnegative(),
      }),
    })
    .parse(await rpc("getLatestBlockhash", [{ commitment: "finalized" }]));
  const q = {
    address: owner,
    memo: `THESIS wallet check v1:${crypto.randomUUID()}`,
    ...block.value,
    expires: now + 60_000,
    feeLamports: 0,
  };
  const fee = z
    .object({ value: z.number().int().nonnegative().nullable() })
    .parse(
      await rpc("getFeeForMessage", [
        getBase64Decoder().decode(memoCheckTransaction(q).messageBytes),
        { commitment: "finalized" },
      ]),
    );
  if (fee.value === null)
    throw new WalletFault("Could not estimate the devnet fee. Prepare again.");
  const balance = z
    .object({ value: z.number().int().nonnegative() })
    .parse(await rpc("getBalance", [owner, { commitment: "finalized" }]));
  if (balance.value < fee.value || balance.value === 0)
    throw new WalletFault(
      "Add devnet test SOL to this wallet before running the check. Mainnet SOL cannot pay devnet fees.",
    );
  return { ...q, feeLamports: fee.value };
}

/** Check the finalized on-chain message, not just the SDK's returned signature. */
export async function verifyMemoCheck(
  owner: string,
  signature: string,
  memo: string,
  rpc = memoCheckRpc(),
) {
  await devnet(rpc);
  const status = z
    .object({
      value: z
        .array(
          z
            .object({
              err: z.unknown(),
              confirmationStatus: z.string().nullish(),
            })
            .nullable(),
        )
        .length(1),
    })
    .parse(await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]));
  const s = status.value[0];
  if (!s) return { status: "pending" as const };
  if (s.err != null) return { status: "failed" as const };
  if (s.confirmationStatus !== "finalized") return { status: "pending" as const };
  const tx = z
    .object({
      meta: z.object({
        err: z.unknown(),
        fee: z.number().int().nonnegative(),
        innerInstructions: z.array(z.unknown()).nullable(),
      }),
      slot: z.number().int().nonnegative(),
      transaction: z.object({
        signatures: z.array(z.string()),
        message: z.object({
          accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean() })),
          instructions: z.array(
            z.object({
              programId: z.string(),
              parsed: z.unknown().optional(),
              data: z.string().optional(),
            }),
          ),
        }),
      }),
    })
    .nullable()
    .parse(
      await rpc("getTransaction", [
        signature,
        { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]),
    );
  if (!tx) return { status: "pending" as const };
  const message = tx.transaction.message,
    ix = message.instructions[0];
  const text =
    ix?.parsed ?? (ix?.data ? new TextDecoder().decode(getBase58Encoder().encode(ix.data)) : null);
  if (
    tx.meta.err != null ||
    tx.transaction.signatures[0] !== signature ||
    tx.transaction.signatures.length !== 1 ||
    message.accountKeys[0]?.pubkey !== owner ||
    !message.accountKeys[0]?.signer ||
    message.accountKeys.filter((k) => k.signer).length !== 1 ||
    message.instructions.length !== 1 ||
    ix?.programId !== MEMO_PROGRAM ||
    text !== memo ||
    (tx.meta.innerInstructions?.length ?? 0) !== 0
  )
    throw new WalletFault("The transaction does not match this wallet's memo-only check.");
  return { status: "verified" as const, slot: tx.slot, feeLamports: tx.meta.fee };
}
