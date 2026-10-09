import type { PriceHistory } from "./market-input";
import type { OnchainRef } from "./onchain-input";
export function createContractChartFallback(
  primary: (id: string, days: 1 | 7 | 30 | 90) => Promise<PriceHistory>,
  contract: (id: string) => Promise<OnchainRef>,
  onchainChart: (ref: OnchainRef, days: 1 | 7 | 30 | 90) => Promise<PriceHistory>,
) {
  return async (id: string, days: 1 | 7 | 30 | 90): Promise<PriceHistory> => {
    try {
      return await primary(id, days);
    } catch (error) {
      if (!/^cmc-[1-9]\d*$/.test(id)) throw error;
      try {
        return await onchainChart(await contract(id), days);
      } catch {
        throw new Error(
          "Historical prices are unavailable from the supported providers for this token and period. Please retry.",
        );
      }
    }
  };
}
