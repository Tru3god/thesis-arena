import { displayAmount, type WalletAsset, type Network } from "./networks";
export type ValuedAsset = WalletAsset & { usd: number | null };
export type PortfolioNetwork = {
  network: Network;
  usd: number | null;
  unpriced: number;
  warnings: string[];
};
export function assetUsd(asset: WalletAsset, price: number | null): number | null {
  if (BigInt(asset.balance) === 0n) return 0;
  if (price === null || !Number.isFinite(price) || price <= 0) return null;
  const result = Number(displayAmount(asset.balance, asset.decimals)) * price;
  return Number.isFinite(result) && result <= Number.MAX_SAFE_INTEGER ? result : null;
}
export function portfolioTotal(rows: PortfolioNetwork[]): number | null {
  const values = rows.flatMap((r) => (r.usd === null ? [] : [r.usd]));
  if (!values.length) return null;
  const total = values.reduce((a, b) => a + b, 0);
  return Number.isFinite(total) && total <= Number.MAX_SAFE_INTEGER ? total : null;
}
