import type { Network, WalletAsset } from "./networks";
// Circle's native mainnet USDC addresses; never identify assets by their ticker.
// https://developers.circle.com/stablecoins/usdc-contract-addresses
export const USDC: Partial<Record<Network, string>> = {
  solana: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  ethereum: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  base: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  polygon: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
};
export function isNativeUsdc(
  network: Network,
  asset: Pick<WalletAsset, "id" | "source" | "decimals">,
) {
  const expected = USDC[network],
    actual = asset.source ?? asset.id;
  return (
    asset.decimals === 6 &&
    !!expected &&
    (network === "solana" ? actual === expected : actual.toLowerCase() === expected)
  );
}
