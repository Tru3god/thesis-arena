import bs58 from "bs58";
import type { Transaction } from "@solana/web3.js";
import { beginWalletVerification, confirmWalletVerification } from "./wallet.functions";
import { walletStatus } from "./checkout.functions";
export interface SolanaWallet {
  publicKey: { toBase58(): string } | null;
  connect(): Promise<{ publicKey: { toBase58(): string } }>;
  signMessage(message: Uint8Array, encoding: "utf8"): Promise<{ signature: Uint8Array }>;
  signTransaction(transaction: Transaction): Promise<Transaction>;
}
export function solanaWallet(): SolanaWallet {
  const w = window as Window & { phantom?: { solana?: SolanaWallet } };
  const provider = w.phantom?.solana;
  if (!provider)
    throw new Error(
      "Open THESIS in Phantom’s mobile browser, or connect using the Phantom browser extension.",
    );
  return provider;
}
export async function proveConnectedWallet() {
  const provider = solanaWallet();
  const { publicKey } = await provider.connect();
  const wallet = publicKey.toBase58();
  const status = await walletStatus();
  if (status.wallet !== wallet || !status.recentProof) {
    const challenge = await beginWalletVerification({ data: { wallet } });
    const proof = await provider.signMessage(new TextEncoder().encode(challenge.message), "utf8");
    if (provider.publicKey?.toBase58() !== wallet)
      throw new Error("Wallet changed. Connect and verify again.");
    await confirmWalletVerification({
      data: { challengeId: challenge.id, signature: bs58.encode(proof.signature) },
    });
  }
  return { provider, wallet };
}
export function displayAtomic(amount: string, decimals = 6) {
  const value = BigInt(amount);
  const scale = 10n ** BigInt(decimals);
  return `${value / scale}.${(value % scale).toString().padStart(decimals, "0")}`.replace(
    /\.?0+$/,
    "",
  );
}
export function priceAtomic(price: string) {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(price))
    throw new Error("Enter a positive USDC price with up to six decimal places.");
  const [whole, fraction = ""] = price.split(".");
  const value = BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6, "0"));
  if (value <= 0n || value > 9007199254740991n)
    throw new Error("Price is outside the supported range.");
  return value.toString();
}
