import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { EmbeddedWalletContext, type EmbeddedWalletState } from "./embedded-wallet-context";
import { useSession } from "@/hooks/use-session";
const Runtime = lazy(async () => {
  if (import.meta.env.SSR) throw new Error("Embedded wallets require a browser.");
  return import("./privy-wallet-runtime");
});
const unavailable = async (): Promise<never> => {
  throw new Error("Wallet service unavailable. Reload to retry.");
};
class WalletErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
/** The SDK loads after login and cannot remount public page content. */
export function EmbeddedWalletBoundary({ children }: { children: ReactNode }) {
  const { user, ready } = useSession();
  const [loaded, setLoaded] = useState(false);
  const [wallet, setWallet] = useState<EmbeddedWalletState>({
    ready: false,
    address: null,
    activate: unavailable,
    exportWallet: unavailable,
    prove: unavailable,
  });
  const userId = ready && user && !user.is_anonymous ? user.id : null;
  useEffect(() => {
    if (userId) setLoaded(true);
  }, [userId]);
  return (
    <EmbeddedWalletContext.Provider
      value={
        userId && wallet.accountId === userId
          ? wallet
          : {
              ready: false,
              address: null,
              activate: unavailable,
              exportWallet: unavailable,
              prove: unavailable,
            }
      }
    >
      {children}
      {loaded && (
        <WalletErrorBoundary
          onError={() =>
            setWallet({
              ready: false,
              address: null,
              accountId: userId,
              error: "Wallet service could not load. Reload to retry.",
              activate: unavailable,
              exportWallet: unavailable,
              prove: unavailable,
            })
          }
        >
          <Suspense fallback={null}>
            <Runtime userId={userId} publish={setWallet} />
          </Suspense>
        </WalletErrorBoundary>
      )}
    </EmbeddedWalletContext.Provider>
  );
}
