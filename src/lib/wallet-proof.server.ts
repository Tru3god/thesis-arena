/** Wallet ownership only. No transaction signing, wallet key storage or payment authorization. */
import { createHash, createPublicKey, verify } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export interface WalletChallenge {
  id: string;
  user_id: string;
  session_id: string;
  wallet: string;
  network: string;
  chain_reference: string;
  origin: string;
  nonce: string;
  message: string;
  created_at: string;
  expires_at: string;
}
export function canonicalWallet(wallet: string) {
  const key = new PublicKey(wallet);
  if (key.toBase58() !== wallet || !PublicKey.isOnCurve(key.toBytes()))
    throw new Error("Use a Solana wallet that can sign an ownership message.");
  return key;
}
export function walletConfiguration(env: Record<string, string | undefined>) {
  const origin = env["THESIS_WALLET_ORIGIN"];
  const genesis = env["THESIS_SOLANA_GENESIS_HASH"];
  if (!origin || !genesis) throw new Error("Wallet verification is not configured yet.");
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || url.username || url.password)
    throw new Error("Wallet verification requires a canonical HTTPS origin.");
  if (bs58.decode(genesis).length !== 32 || bs58.encode(bs58.decode(genesis)) !== genesis)
    throw new Error("Wallet verification requires the configured Solana genesis hash.");
  return { origin, genesis };
}
const timestamp = (date: string) => new Date(date).toISOString().replace(".000Z", "Z");
export function walletMessage(c: WalletChallenge) {
  return `${new URL(c.origin).host} requests verification of your THESIS account wallet.\nWallet: ${c.wallet}\nNetwork: solana:${c.chain_reference}\nURI: ${c.origin}\nVersion: 1\nChallenge ID: ${c.id}\nNonce: ${c.nonce}\nIssued At: ${timestamp(c.created_at)}\nExpiration Time: ${timestamp(c.expires_at)}\nThis signature proves wallet ownership only. It does not authorize payments or withdrawals.`;
}
export function verifyWalletProof(
  c: WalletChallenge,
  signature: string,
  config: { origin: string; genesis: string },
  now = Date.now(),
) {
  if (
    c.network !== "solana" ||
    c.origin !== config.origin ||
    c.chain_reference !== config.genesis ||
    !/^[a-f0-9]{64}$/.test(c.nonce) ||
    c.message !== walletMessage(c) ||
    Date.parse(c.created_at) > now ||
    Date.parse(c.expires_at) <= now ||
    Date.parse(c.expires_at) - Date.parse(c.created_at) !== 300_000
  )
    throw new Error("Wallet challenge expired or does not match this THESIS deployment.");
  let bytes: Uint8Array;
  try {
    bytes = bs58.decode(signature);
  } catch {
    throw new Error("Invalid wallet signature.");
  }
  const key = canonicalWallet(c.wallet);
  const publicKey = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.toBuffer()]),
    format: "der",
    type: "spki",
  });
  if (bytes.length !== 64 || !verify(null, Buffer.from(c.message, "utf8"), publicKey, bytes))
    throw new Error("The signature does not match this wallet and challenge.");
  return createHash("sha256").update(bytes).digest("hex");
}
