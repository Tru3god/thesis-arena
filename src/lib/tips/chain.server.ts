import { createHash } from "node:crypto";
import {
  address,
  isAddress,
  isOffCurveAddress,
  createNoopSigner,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  compileTransaction,
  getTransactionEncoder,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
  getBase64Decoder,
  getBase58Decoder,
  type Instruction,
} from "@solana/kit";
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import { balances, checkNetwork, sol } from "@/lib/wallet/chain.server";
import { USDC } from "@/lib/wallet/usdc";
import { WalletFault } from "@/lib/wallet/errors";
import type { TransferQuote } from "@/lib/wallet/networks";
import { tipSplit } from "./input";
import { tipSetting } from "./env.server";

/** Includes every instruction/account/permission but permits SDK blockhash refresh. */
export function tipMessageDigest(bytes: Uint8Array) {
  const tx = getTransactionDecoder().decode(bytes);
  const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (m.version !== 0 || m.addressTableLookups?.length || m.header.numSignerAccounts !== 1)
    throw new WalletFault("Unsupported tip transaction.");
  return createHash("sha256")
    .update(
      JSON.stringify({
        // Preserve the original fingerprint shape for already-issued quotes.
        header: {
          numRequiredSignatures: m.header.numSignerAccounts,
          numReadonlySignedAccounts: m.header.numReadonlySignerAccounts,
          numReadonlyUnsignedAccounts: m.header.numReadonlyNonSignerAccounts,
        },
        accounts: m.staticAccounts,
        instructions: m.instructions.map((i) => ({
          program: i.programAddressIndex,
          accounts: [...(i.accountIndices ?? [])],
          data: Buffer.from(i.data ?? []).toString("hex"),
        })),
      }),
    )
    .digest("hex");
}
export function treasuryAddress(requireTipping = true) {
  if (requireTipping && tipSetting("THESIS_TIPS_ENABLED") !== "true")
    throw new WalletFault(
      "Tipping is not available yet. Set THESIS_TIPS_ENABLED to true in the server configuration.",
    );
  const value = tipSetting("THESIS_TIPS_SOLANA_TREASURY");
  if (!value)
    throw new WalletFault(
      "Tipping is not available yet. THESIS_TIPS_SOLANA_TREASURY is missing from the server configuration.",
    );
  if (
    !isAddress(value) ||
    isOffCurveAddress(address(value)) ||
    value === "11111111111111111111111111111111"
  )
    throw new WalletFault(
      "Tipping is not available yet. THESIS_TIPS_SOLANA_TREASURY must be a valid Solana wallet public address.",
    );
  return value;
}
export async function buildTip(
  id: string,
  owner: string,
  creator: string,
  treasury: string,
  amount: string,
  memo = `THESIS tip ${id}`,
) {
  const split = tipSplit(amount);
  for (const target of [owner, creator, treasury])
    if (!isAddress(target) || isOffCurveAddress(address(target)))
      throw new WalletFault("A valid Solana wallet is required.");
  if (new Set([owner, creator, treasury]).size !== 3)
    throw new WalletFault("Tipper, publisher and treasury must be different wallets.");
  await checkNetwork("solana");
  const list = await balances("solana", owner, []);
  const asset = list.assets.find(
    (a) =>
      a.source === USDC.solana &&
      a.decimals === 6 &&
      a.supported &&
      BigInt(a.balance) >= BigInt(split.gross),
  );
  if (!asset)
    throw new WalletFault(
      "Insufficient spendable Solana USDC. If funds are spread across token accounts, consolidate them first.",
    );
  const signer = createNoopSigner(address(owner)),
    mint = address(USDC.solana!);
  const instructions: Instruction[] = [];
  let rent = 0n;
  for (const [recipient, value] of [
    [creator, split.creator],
    [treasury, split.platform],
  ]) {
    const [ata] = await findAssociatedTokenPda({
      owner: address(recipient!),
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const account = await sol<{ value: unknown }>("getAccountInfo", [
      ata,
      { encoding: "base64", commitment: "confirmed" },
    ]);
    if (!account.value)
      rent += BigInt(await sol<number>("getMinimumBalanceForRentExemption", [165]));
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: signer,
        ata,
        owner: address(recipient!),
        mint,
      }),
      getTransferCheckedInstruction({
        source: address(asset.id),
        mint,
        destination: ata,
        authority: signer,
        amount: BigInt(value!),
        decimals: 6,
      }),
    );
  }
  instructions.push({
    programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    data: new TextEncoder().encode(memo),
  });
  const block = await sol<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  const timed = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: block.value.blockhash as never,
      lastValidBlockHeight: BigInt(block.value.lastValidBlockHeight),
    },
    setTransactionMessageFeePayer(address(owner), createTransactionMessage({ version: 0 })),
  );
  const tx = compileTransaction(appendTransactionMessageInstructions(instructions, timed));
  const bytes = getTransactionEncoder().encode(tx);
  const fee = await sol<{ value: number | null }>("getFeeForMessage", [
    getBase64Decoder().decode(tx.messageBytes),
    { commitment: "confirmed" },
  ]);
  if (fee.value === null || !Number.isSafeInteger(fee.value))
    throw new WalletFault("Network fee unavailable. Refresh the estimate.");
  if (BigInt(fee.value) + rent > BigInt(list.assets.find((a) => a.id === "native")!.balance))
    throw new WalletFault("Insufficient SOL for network fees and token-account creation.");
  const simulation = await sol<{ value: { err: unknown } }>("simulateTransaction", [
    getBase64Decoder().decode(bytes),
    { encoding: "base64", sigVerify: false, commitment: "confirmed" },
  ]);
  if (simulation.value.err)
    throw new WalletFault("Tip simulation failed. Check your USDC and SOL balances.");
  const transfer: TransferQuote = {
    network: "solana",
    address: owner,
    asset: asset.id,
    recipient: creator,
    amount,
    atomic: split.gross,
    symbol: "USDC",
    decimals: 6,
    fee: String(fee.value),
    rent: String(rent),
    expires: Date.now() + 60000,
    transaction: Array.from(bytes),
  };
  return { split, transfer, digest: tipMessageDigest(new Uint8Array(bytes)) };
}
export type TipTransaction = {
  meta: { err: unknown } | null;
  transaction: [string, string];
  slot: number;
};
export function verifyTipTransaction(
  result: TipTransaction,
  expectedDigest: string,
  signature?: string,
) {
  if (!result.meta || !Number.isSafeInteger(result.slot) || result.slot < 1)
    throw new WalletFault("Tip verification data is unavailable. Retry verification.");
  if (
    result.transaction[1] !== "base64" ||
    tipMessageDigest(Buffer.from(result.transaction[0], "base64")) !== expectedDigest
  )
    throw new WalletFault(
      "This transaction does not match the approved tip, recipients and split.",
    );
  if (signature) {
    const proofSignature = Object.values(
      getTransactionDecoder().decode(Buffer.from(result.transaction[0], "base64")).signatures,
    )[0];
    if (!proofSignature || getBase58Decoder().decode(proofSignature) !== signature)
      throw new WalletFault("The transaction signature does not match this tip proof.");
  }
  return result.meta.err === null ? "confirmed" : "failed";
}
