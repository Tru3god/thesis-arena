import { z } from "zod";
import {
  address,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
} from "@solana/kit";
import { MEMO_PROGRAM } from "./wallet/memo-check";
const date = z.string().datetime({ offset: true });
export const anchorRecordSchema = z.object({
  thesis_id: z.string().uuid(),
  author_id: z.string().uuid(),
  signer: z.string().min(32).max(44).nullable(),
  cluster: z.enum(["devnet", "mainnet"]),
  schema_version: z.literal(1),
  original_matches: z.boolean(),
  snapshot_text: z.string().min(1).max(100000),
  content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  prepared_at: date,
  signature: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
    .nullable(),
  finalized_slot: z.number().int().positive().nullable(),
  block_time: date.nullable(),
  verified_at: date.nullable(),
});
export type AnchorRecord = z.infer<typeof anchorRecordSchema>;
export const anchorCommitmentSchema = anchorRecordSchema.omit({
  snapshot_text: true,
  original_matches: true,
});
export type AnchorCommitment = z.infer<typeof anchorCommitmentSchema>;
export type AnchorCluster = AnchorRecord["cluster"];
export const ANCHOR_GENESIS = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
} as const;
export const anchorExplorer = (kind: "tx" | "address", value: string, cluster: AnchorCluster) =>
  `https://explorer.solana.com/${kind}/${encodeURIComponent(value)}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
export const anchorStorageKey = (user: string, thesis: string, cluster: AnchorCluster) =>
  `thesis:proof-${cluster}:${user}:${thesis}`;
export const anchorMemo = (r: Pick<AnchorRecord, "thesis_id" | "content_hash">) =>
  `THESIS proof v1:${r.thesis_id}:${r.content_hash}`;
export async function snapshotHash(text: string) {
  const bytes = new TextEncoder().encode(text);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function validateAnchorSnapshot(r: AnchorRecord) {
  if (!r.original_matches)
    throw new Error("The current publication differs from its preserved original snapshot.");
  if ((await snapshotHash(r.snapshot_text)) !== r.content_hash)
    throw new Error("Original snapshot fingerprint does not match.");
  const payload = JSON.parse(r.snapshot_text) as Record<string, unknown>;
  if (
    payload["schema"] !== "thesis-proof-v1" ||
    payload["thesisId"] !== r.thesis_id ||
    payload["authorId"] !== r.author_id
  )
    throw new Error("Original snapshot identity does not match.");
}
export const anchorQuoteSchema = z
  .object({
    thesisId: z.string().uuid(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    address: z.string().min(32).max(44),
    blockhash: z.string().min(32).max(44),
    lastValidBlockHeight: z.number().int().nonnegative(),
    expires: z.number().int().positive(),
    feeLamports: z.number().int().nonnegative(),
    cluster: z.enum(["devnet", "mainnet"]),
  })
  .strict();
export type AnchorQuote = z.infer<typeof anchorQuoteSchema>;
export function anchorTransaction(value: AnchorQuote) {
  const q = anchorQuoteSchema.parse(value);
  return compileTransaction(
    appendTransactionMessageInstructions(
      [
        {
          programAddress: address(MEMO_PROGRAM),
          data: new TextEncoder().encode(
            anchorMemo({ thesis_id: q.thesisId, content_hash: q.hash }),
          ),
        },
      ],
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: q.blockhash as never, lastValidBlockHeight: BigInt(q.lastValidBlockHeight) },
        setTransactionMessageFeePayer(address(q.address), createTransactionMessage({ version: 0 })),
      ),
    ),
  );
}
export function anchorBytes(q: AnchorQuote) {
  return new Uint8Array(getTransactionEncoder().encode(anchorTransaction(q)));
}
