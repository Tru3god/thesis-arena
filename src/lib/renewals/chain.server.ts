import { savedPaymentSplit } from "@/lib/payment-fees";
import { createHash } from "node:crypto";
import {
  address,
  createNoopSigner,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
  getTransactionDecoder,
  getBase64Decoder,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import { sol, checkNetwork } from "@/lib/wallet/chain.server";
import { USDC } from "@/lib/wallet/usdc";
import { WalletFault } from "@/lib/wallet/errors";
import {
  tipMessageDigest,
  verifyTipTransaction,
  type TipTransaction,
} from "@/lib/tips/chain.server";
import type { RenewalPolicyTerms } from "./policy.server";
export const MAX_RENEWAL_FEE = 10000;
/** Unlike interactive quotes, scheduled submissions never allow a blockhash replacement. */
export function renewalMessageDigest(bytes: Uint8Array) {
  return createHash("sha256")
    .update(new Uint8Array(getTransactionDecoder().decode(bytes).messageBytes))
    .digest("hex");
}
export async function buildRenewalTransaction(t: RenewalPolicyTerms) {
  await checkNetwork("solana");
  const mint = address(USDC.solana!);
  const ata = async (owner: string) =>
    (
      await findAssociatedTokenPda({
        owner: address(owner),
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0];
  const source = await ata(t.payer),
    destinations = [await ata(t.creator), await ata(t.treasury)];
  const amount = BigInt(t.amountAtomic);
  if (
    amount < 100000n ||
    amount > 10000000000n ||
    amount % 10n !== 0n ||
    new Set([t.payer, t.creator, t.treasury]).size !== 3
  )
    throw new WalletFault("Invalid renewal terms.");
  // Account creation is deliberately absent: the consent policy allows only two transfers.
  for (const [account, owner] of [
    [source, t.payer],
    [destinations[0]!, t.creator],
    [destinations[1]!, t.treasury],
  ]) {
    const info = await sol<{
      value: {
        owner: string;
        data: { parsed: { info: { mint: string; owner: string; state: string } } };
      } | null;
    }>("getAccountInfo", [account, { encoding: "jsonParsed", commitment: "confirmed" }]);
    const token = info.value?.data?.parsed?.info;
    if (
      info.value?.owner !== TOKEN_PROGRAM_ADDRESS ||
      token?.mint !== mint ||
      token.owner !== owner ||
      token.state !== "initialized"
    )
      throw new WalletFault("Renewal USDC accounts are unavailable.");
  }
  const balance = await sol<{ value: { amount: string; decimals: number } }>(
    "getTokenAccountBalance",
    [source, { commitment: "confirmed" }],
  );
  if (balance.value.decimals !== 6 || BigInt(balance.value.amount) < amount)
    throw new WalletFault("Insufficient Solana USDC for renewal.");
  const preparedSlot = await sol<number>("getSlot", [{ commitment: "finalized" }]);
  const block = await sol<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  const signer = createNoopSigner(address(t.payer));
  const split = savedPaymentSplit(t.amountAtomic, t.feePolicy ?? "legacy-10pct");
  const instructions = destinations.map((destination, i) =>
    getTransferCheckedInstruction({
      source,
      mint,
      destination,
      authority: signer,
      amount: BigInt(i ? split.platformAtomic : split.creatorAtomic),
      decimals: 6,
    }),
  );
  const message = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: block.value.blockhash as never,
      lastValidBlockHeight: BigInt(block.value.lastValidBlockHeight),
    },
    setTransactionMessageFeePayer(address(t.payer), createTransactionMessage({ version: 0 })),
  );
  const tx = compileTransaction(appendTransactionMessageInstructions(instructions, message));
  const bytes = getTransactionEncoder().encode(tx),
    transaction = getBase64Decoder().decode(bytes);
  const fee = await sol<{ value: number | null }>("getFeeForMessage", [
    getBase64Decoder().decode(tx.messageBytes),
    { commitment: "confirmed" },
  ]);
  const native = await sol<{ value: number }>("getBalance", [t.payer, { commitment: "confirmed" }]);
  if (
    fee.value === null ||
    !Number.isSafeInteger(fee.value) ||
    fee.value < 0 ||
    fee.value > MAX_RENEWAL_FEE ||
    native.value < fee.value
  )
    throw new WalletFault("Insufficient SOL or renewal fee exceeds the limit.");
  const simulation = await sol<{ value: { err: unknown } }>("simulateTransaction", [
    transaction,
    { encoding: "base64", sigVerify: false, commitment: "confirmed" },
  ]);
  if (simulation.value.err) throw new WalletFault("Renewal simulation failed.");
  return { transaction, digest: renewalMessageDigest(new Uint8Array(bytes)), preparedSlot };
}
export function verifyRenewalTransaction(
  proof: TipTransaction & { meta: { err: unknown; fee?: number } | null },
  transaction: string,
  digest: string,
  signature: string,
  preparedSlot: number,
) {
  const unsigned = Buffer.from(transaction, "base64"),
    signed = Buffer.from(proof.transaction[0], "base64");
  if (
    renewalMessageDigest(unsigned) !== digest ||
    renewalMessageDigest(signed) !== digest ||
    proof.slot < preparedSlot ||
    !Number.isSafeInteger(proof.meta?.fee) ||
    proof.meta!.fee! < 0 ||
    proof.meta!.fee! > MAX_RENEWAL_FEE
  )
    throw new WalletFault("Renewal proof differs from the stored submission.");
  return verifyTipTransaction(proof, tipMessageDigest(unsigned), signature);
}
