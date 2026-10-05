import type { TokenIdentity } from "./market-input";
/** Explicit native asset identities. Never derive backup membership from a symbol alone. */
export const chartIdentities: Record<
  string,
  TokenIdentity & {
    cmcId: number;
    krakenPair: string;
    coinbaseProduct: string;
  }
> = {
  bitcoin: {
    id: "bitcoin",
    name: "Bitcoin",
    symbol: "btc",
    cmcId: 1,
    krakenPair: "XBTUSD",
    coinbaseProduct: "BTC-USD",
  },
  ethereum: {
    id: "ethereum",
    name: "Ethereum",
    symbol: "eth",
    cmcId: 1027,
    krakenPair: "ETHUSD",
    coinbaseProduct: "ETH-USD",
  },
  solana: {
    id: "solana",
    name: "Solana",
    symbol: "sol",
    cmcId: 5426,
    krakenPair: "SOLUSD",
    coinbaseProduct: "SOL-USD",
  },
};

export function chartIdentity(id: string) {
  return Object.hasOwn(chartIdentities, id) ? chartIdentities[id] : undefined;
}
