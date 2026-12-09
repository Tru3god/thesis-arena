import { createContext, useContext } from "react";
import type { Family, TransferQuote } from "@/lib/wallet/networks";
export type WalletState = {
  status: "unconfigured" | "loading" | "connecting" | "creating" | "ready" | "failed";
  error: string;
  addresses: Partial<Record<Family, string>>;
  retry: () => void;
  send: (q: TransferQuote) => Promise<string>;
  sendThesisAnchor?: (q: import("@/lib/thesis-anchor").AnchorQuote) => Promise<string>;
  sendDevnetMemoCheck?: (q: import("@/lib/wallet/memo-check").MemoCheck) => Promise<string>;
  signBountyFunding?: (request: {
    wire: string;
    address: string;
    expires: number;
  }) => Promise<string>;
  signBountySubmission?: (request: {
    wire: string;
    address: string;
    expires: number;
  }) => Promise<string>;
  signBountyAward?: (request: {
    wire: string;
    address: string;
    expires: number;
  }) => Promise<string>;
  manageSecurity: () => Promise<void>;
  exportWallet: (family: Family, address: string) => Promise<void>;
  authorizeRenewal?: (permission: {
    address: string;
    signerId: string;
    policyId: string;
  }) => Promise<void>;
};
export const WalletContext = createContext<WalletState | null>(null);
export function useThesisWallet() {
  const s = useContext(WalletContext);
  if (!s) throw new Error("Wallet provider is unavailable.");
  return s;
}
