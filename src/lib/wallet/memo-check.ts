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

export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const memoCheckSchema = z
  .object({
    address: z.string().min(32).max(44),
    memo: z.string().regex(/^THESIS wallet check v1:[0-9a-f-]{36}$/),
    blockhash: z.string().min(32).max(44),
    lastValidBlockHeight: z.number().int().nonnegative(),
    expires: z.number().int().positive(),
    feeLamports: z.number().int().nonnegative(),
  })
  .strict();
export type MemoCheck = z.infer<typeof memoCheckSchema>;

/** Fixed memo-only message; callers cannot supply transfers or arbitrary instructions. */
export function memoCheckTransaction(value: MemoCheck) {
  const q = memoCheckSchema.parse(value);
  const message = appendTransactionMessageInstructions(
    [{ programAddress: address(MEMO_PROGRAM), data: new TextEncoder().encode(q.memo) }],
    setTransactionMessageLifetimeUsingBlockhash(
      {
        blockhash: q.blockhash as never,
        lastValidBlockHeight: BigInt(q.lastValidBlockHeight),
      },
      setTransactionMessageFeePayer(address(q.address), createTransactionMessage({ version: 0 })),
    ),
  );
  return compileTransaction(message);
}
export function memoCheckBytes(q: MemoCheck) {
  return new Uint8Array(getTransactionEncoder().encode(memoCheckTransaction(q)));
}
