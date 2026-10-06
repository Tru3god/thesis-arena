import { mainnet, base, bsc, polygon } from "viem/chains";
export const NETWORKS = {
  solana: {
    name: "Solana",
    family: "solana",
    symbol: "SOL",
    decimals: 9,
    chainId: 0,
    explorer: "https://solscan.io",
    rpc: "https://solana-rpc.publicnode.com",
  },
  ethereum: {
    name: "Ethereum",
    family: "ethereum",
    symbol: "ETH",
    decimals: 18,
    chainId: 1,
    explorer: "https://etherscan.io",
    rpc: "https://ethereum-rpc.publicnode.com",
    chain: mainnet,
  },
  base: {
    name: "Base",
    family: "ethereum",
    symbol: "ETH",
    decimals: 18,
    chainId: 8453,
    explorer: "https://basescan.org",
    rpc: "https://base-rpc.publicnode.com",
    chain: base,
  },
  bnb: {
    name: "BNB Chain",
    family: "ethereum",
    symbol: "BNB",
    decimals: 18,
    chainId: 56,
    explorer: "https://bscscan.com",
    rpc: "https://bsc-dataseed.binance.org",
    chain: bsc,
  },
  polygon: {
    name: "Polygon",
    family: "ethereum",
    symbol: "POL",
    decimals: 18,
    chainId: 137,
    explorer: "https://polygonscan.com",
    rpc: "https://polygon-bor-rpc.publicnode.com",
    chain: polygon,
  },
} as const;
export type Network = keyof typeof NETWORKS;
export type Family = "ethereum" | "solana";
export const networkNames = Object.keys(NETWORKS) as Network[];
export function network(value: string): Network {
  if (!Object.hasOwn(NETWORKS, value)) throw new Error("Unsupported network.");
  return value as Network;
}
export function atomicAmount(value: string, decimals: number) {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36 ||
    !/^(0|[1-9]\d*)(\.\d+)?$/.test(value) ||
    value.length > 80
  )
    throw new Error("Enter a valid positive amount.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) throw new Error("Amount has too many decimal places.");
  const result =
    BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (result <= 0n || result > 2n ** 256n - 1n)
    throw new Error("Amount is outside the supported range.");
  return result;
}
export function displayAmount(value: string, decimals: number) {
  const v = BigInt(value),
    scale = 10n ** BigInt(decimals);
  return decimals
    ? `${v / scale}.${(v % scale).toString().padStart(decimals, "0")}`.replace(/\.?0+$/, "")
    : String(v);
}
export type WalletAsset = {
  id: string;
  symbol: string;
  decimals: number;
  balance: string;
  supported: boolean;
  source?: string;
};
export type WalletHistory = {
  hash: string;
  status: "pending" | "confirmed" | "failed";
  time: number | null;
  direction: "sent" | "received" | "activity";
};
export type TransferInput = { network: Network; asset: string; recipient: string; amount: string };
export type TransferQuote = TransferInput & {
  address: string;
  decimals: number;
  symbol: string;
  atomic: string;
  fee: string;
  rent: string;
  expires: number;
  transaction: { to: string; value: string; data: string; gas: string } | number[];
};
