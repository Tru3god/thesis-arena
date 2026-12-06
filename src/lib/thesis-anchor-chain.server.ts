import { z } from "zod";
import { getBase64Decoder, getBase58Encoder } from "@solana/kit";
import { memoCheckRpc } from "./wallet/memo-check.server";
import { MEMO_PROGRAM } from "./wallet/memo-check";
import { BOUNTY_GENESIS } from "./research-bounties/model";
import { WalletFault } from "./wallet/errors";
import {
  anchorMemo,
  anchorTransaction,
  validateAnchorSnapshot,
  type AnchorRecord,
} from "./thesis-anchor";
import type { BountyRpc } from "./research-bounties/chain.server";
async function devnet(rpc: BountyRpc) {
  if ((await rpc("getGenesisHash", [])) !== BOUNTY_GENESIS)
    throw new WalletFault("Proof of Thesis currently requires Solana devnet.");
}
export async function prepareAnchorTransaction(
  r: AnchorRecord,
  rpc = memoCheckRpc(),
  now = Date.now(),
) {
  await validateAnchorSnapshot(r);
  await devnet(rpc);
  if (r.signature) throw new WalletFault("This thesis already has a finalized anchor.");
  const block = z
    .object({
      value: z.object({
        blockhash: z.string(),
        lastValidBlockHeight: z.number().int().nonnegative(),
      }),
    })
    .parse(await rpc("getLatestBlockhash", [{ commitment: "finalized" }]));
  const q = {
    thesisId: r.thesis_id,
    hash: r.content_hash,
    address: r.signer,
    ...block.value,
    expires: now + 60000,
    feeLamports: 0,
  };
  const fee = z
    .object({ value: z.number().int().nonnegative().nullable() })
    .parse(
      await rpc("getFeeForMessage", [
        getBase64Decoder().decode(anchorTransaction(q).messageBytes),
        { commitment: "finalized" },
      ]),
    );
  if (fee.value === null)
    throw new WalletFault("Could not estimate the devnet anchor fee. Prepare again.");
  const balance = z
    .object({ value: z.number().int().nonnegative() })
    .parse(await rpc("getBalance", [r.signer, { commitment: "finalized" }]));
  if (balance.value < fee.value || balance.value === 0)
    throw new WalletFault("Add devnet test SOL to your THESIS wallet before anchoring.");
  return { ...q, feeLamports: fee.value };
}
export async function verifyAnchorTransaction(
  r: AnchorRecord,
  signature: string,
  rpc = memoCheckRpc(),
) {
  await validateAnchorSnapshot(r);
  await devnet(rpc);
  const status = z
    .object({
      value: z
        .array(z.object({ err: z.unknown(), confirmationStatus: z.string().nullish() }).nullable())
        .length(1),
    })
    .parse(await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]));
  const s = status.value[0];
  if (!s) return { status: "pending" as const };
  if (s.err != null) return { status: "failed" as const };
  if (s.confirmationStatus !== "finalized") return { status: "pending" as const };
  const tx = z
    .object({
      slot: z.number().int().positive(),
      blockTime: z.number().int().positive().nullable(),
      meta: z.object({ err: z.unknown(), innerInstructions: z.array(z.unknown()).nullable() }),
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
  if (!tx || tx.blockTime === null) return { status: "pending" as const };
  const m = tx.transaction.message,
    ix = m.instructions[0];
  const memo =
    ix?.parsed ?? (ix?.data ? new TextDecoder().decode(getBase58Encoder().encode(ix.data)) : null);
  if (
    tx.meta.err != null ||
    tx.transaction.signatures.length !== 1 ||
    tx.transaction.signatures[0] !== signature ||
    m.accountKeys[0]?.pubkey !== r.signer ||
    !m.accountKeys[0]?.signer ||
    m.accountKeys.filter((k) => k.signer).length !== 1 ||
    m.instructions.length !== 1 ||
    ix?.programId !== MEMO_PROGRAM ||
    memo !== anchorMemo(r) ||
    (tx.meta.innerInstructions?.length ?? 0) !== 0 ||
    tx.blockTime * 1000 < Math.floor(Date.parse(r.prepared_at) / 1000) * 1000 - 120000
  )
    throw new WalletFault(
      "Finalized transaction does not match the original thesis fingerprint and author wallet.",
    );
  return {
    status: "verified" as const,
    slot: tx.slot,
    blockTime: new Date(tx.blockTime * 1000).toISOString(),
  };
}
