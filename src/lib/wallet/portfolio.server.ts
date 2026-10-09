import { isNativeUsdc } from "./usdc";
import { balances } from "./chain.server";
import { unifiedMarketProvider } from "../market-data.server";
import { onchainProvider } from "../onchain-market.server";
import { assetUsd, type PortfolioNetwork } from "./portfolio";
import { networkNames, type Network, type Family } from "./networks";
import type { OnchainRef } from "../onchain-input";
async function priceWithinBudget<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Price unavailable")), 5000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
const nativeIds: Record<Network, string> = {
  solana: "solana",
  ethereum: "ethereum",
  base: "ethereum",
  bnb: "binancecoin",
  polygon: "polygon-ecosystem-token",
};
export async function walletPortfolio(
  addresses: Record<Family, string>,
  tokens: Partial<Record<Network, string[] | undefined>>,
) {
  const rows = await Promise.all(
    networkNames.map(async (network): Promise<PortfolioNetwork> => {
      try {
        const family = network === "solana" ? "solana" : "ethereum";
        const data = await balances(network, addresses[family], tokens[network] ?? []);
        let nativePrice: number | null = null;
        if (data.assets.some((a) => a.id === "native" && BigInt(a.balance) > 0n)) {
          try {
            nativePrice =
              (await priceWithinBudget(unifiedMarketProvider.quotes([nativeIds[network]]))).find(
                (quote) => quote.id === nativeIds[network],
              )?.price ?? null;
          } catch {
            /* Unpriced is explicit. */
          }
        }
        const valuationAssets = [...data.assets].sort(
          (a, b) => Number(isNativeUsdc(network, b)) - Number(isNativeUsdc(network, a)),
        );
        let usdcQuote: Promise<number | null> | undefined;
        const usdcPrice = () =>
          (usdcQuote ??= (async () => {
            for (const id of ["cmc-3408", "usd-coin"]) {
              try {
                const q = (await priceWithinBudget(unifiedMarketProvider.quotes([id]))).find(
                  (q) => q.id === id,
                );
                if (q?.price != null && Number.isFinite(q.price) && q.price > 0) return q.price;
              } catch {
                /* Try the next independently matched provider. */
              }
            }
            return null;
          })());
        const values: (number | null)[] = [];
        const priceDeadline = Date.now() + 15000;
        // Bound provider concurrency; retain individual Solana token accounts so balances are not lost.
        for (let i = 0; i < valuationAssets.length; i += 4) {
          values.push(
            ...(await Promise.all(
              valuationAssets.slice(i, i + 4).map(async (asset) => {
                if (asset.id === "native") return assetUsd(asset, nativePrice);
                if (BigInt(asset.balance) === 0n) return 0;
                if (Date.now() > priceDeadline) return null;
                if (isNativeUsdc(network, asset)) {
                  const price = await usdcPrice();
                  if (price !== null) return assetUsd(asset, price);
                }
                try {
                  const ref: OnchainRef = {
                    network: network === "bnb" ? "bsc" : network,
                    address: asset.source ?? asset.id,
                  };
                  return assetUsd(
                    asset,
                    (await priceWithinBudget(onchainProvider.snapshot(ref))).price,
                  );
                } catch {
                  return null;
                }
              }),
            )),
          );
        }
        const priced = values.filter((v): v is number => v !== null);
        const total = priced.reduce((a, b) => a + b, 0);
        return {
          network,
          usd:
            priced.length && Number.isFinite(total) && total <= Number.MAX_SAFE_INTEGER
              ? total
              : null,
          unpriced: values.length - priced.length,
          warnings: data.warnings,
        };
      } catch {
        return {
          network,
          usd: null,
          unpriced: 0,
          warnings: ["Network balances could not be loaded."],
        };
      }
    }),
  );
  return { networks: rows, retrievedAt: new Date().toISOString() };
}
