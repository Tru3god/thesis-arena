import { Component, useEffect, useState, type ReactNode } from "react";
import { createClientOnlyFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { WalletContext, type WalletState } from "./context";
// Remove the SDK import from the server graph, not merely from SSR execution.
const loadWalletRuntime = createClientOnlyFn(async () => {
  const { ensureWalletBuffer } = await import("./browser-buffer");
  ensureWalletBuffer();
  return import("./runtime");
});
const unavailable: WalletState = {
  status: "unconfigured",
  error: "Wallet setup is not available yet.",
  addresses: {},
  retry: () => {},
  send: async () => {
    throw new Error("Wallet unavailable.");
  },
  manageSecurity: async () => {
    throw new Error("Wallet unavailable.");
  },
  exportWallet: async () => {
    throw new Error("Wallet unavailable.");
  },
};
class WalletErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
export function WalletBoundary({ children }: { children: ReactNode }) {
  const { user, ready } = useSession();
  const [Runtime, setRuntime] = useState<null | typeof import("./runtime").WalletRuntime>(null),
    [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0);
  const userId = user?.id;
  const appId = import.meta.env["VITE_PRIVY_APP_ID"] as string | undefined;
  useEffect(() => {
    if (!appId || !userId || !ready) return;
    let active = true;
    loadWalletRuntime()
      .then((m) => {
        if (active) setRuntime(() => m.WalletRuntime);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [appId, userId, ready, attempt]);
  const state: WalletState = {
    ...unavailable,
    status: !appId ? "unconfigured" : failed ? "failed" : "connecting",
    error: failed ? "Could not load the wallet. Try again." : unavailable.error,
    retry: () => {
      setFailed(false);
      setAttempt((v) => v + 1);
    },
  };
  const fallback = <WalletContext.Provider value={state}>{children}</WalletContext.Provider>;
  if (!appId || !Runtime || !user) return fallback;
  return (
    <WalletErrorBoundary
      key={`${user.id}:${attempt}`}
      fallback={
        <WalletContext.Provider
          value={{
            ...state,
            status: "failed",
            error: "Wallet could not load. Retry wallet connection.",
          }}
        >
          {children}
        </WalletContext.Provider>
      }
    >
      <Runtime appId={appId} userId={user.id}>
        {children}
      </Runtime>
    </WalletErrorBoundary>
  );
}
