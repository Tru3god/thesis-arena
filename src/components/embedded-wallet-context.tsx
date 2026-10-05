import { createContext, useContext } from "react";
import type { SolanaWallet } from "@/lib/solana-wallet";
export type EmbeddedWalletState = {
  accountId?: string | null;
  ready: boolean;
  error?: string;
  retryAuth?: () => Promise<void>;
  address: string | null;
  activate: () => Promise<void>;
  exportWallet: () => Promise<void>;
  prove: () => Promise<{ provider: SolanaWallet; wallet: string }>;
};
const unavailable = async (): Promise<never> => {
  throw new Error("Embedded wallet is still loading. Try again shortly.");
};
export const EmbeddedWalletContext = createContext<EmbeddedWalletState>({
  ready: false,
  address: null,
  activate: unavailable,
  exportWallet: unavailable,
  prove: unavailable,
});
export const useEmbeddedWallet = () => useContext(EmbeddedWalletContext);
