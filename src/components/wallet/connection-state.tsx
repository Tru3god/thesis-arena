import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, LoaderCircle, RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { WalletState } from "./context";

type ConnectionStatus = WalletState["status"] | "account";
const copy: Record<ConnectionStatus, { title: string; detail: string }> = {
  account: { title: "Checking your account…", detail: "Waiting for your THESIS sign-in to load." },
  loading: { title: "Loading your wallet…", detail: "Preparing the secure wallet connection." },
  connecting: { title: "Connecting your wallet…", detail: "Verifying the wallet linked to your THESIS account." },
  creating: { title: "Setting up your wallets…", detail: "Creating or linking your Solana and EVM wallets. Please keep this page open." },
  ready: { title: "Wallet connected", detail: "Your wallet is ready." },
  failed: { title: "Wallet couldn’t connect", detail: "Try connecting again. If this continues, wallet setup may need attention." },
  unconfigured: { title: "Wallet setup unavailable", detail: "Wallet service is not configured yet. You can continue using THESIS." },
};

export function WalletConnectionState({ status, error, retry }: {
  status: ConnectionStatus;
  error?: string;
  retry?: () => void;
}) {
  const [online, setOnline] = useState(true);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const busy = ["account", "loading", "connecting", "creating"].includes(status);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    setSlow(false);
    if (!busy || !online) return;
    const timer = setTimeout(() => setSlow(true), 20000);
    return () => clearTimeout(timer);
  }, [status, busy, online, attempt]);
  const failed = status === "failed";
  const canRetry = retry && online && (failed || (slow && ["loading", "connecting"].includes(status)));
  const Icon = !online ? WifiOff : failed || status === "unconfigured" ? AlertTriangle : LoaderCircle;
  return (
    <section className="border-y border-border py-8 sm:py-10" aria-label="Wallet connection">
      <div className="flex items-start gap-4 max-w-2xl">
        <Icon aria-hidden="true" size={24} className={`shrink-0 mt-1 ${busy && online ? "motion-safe:animate-spin" : "text-muted-foreground"}`} />
        <div className="min-w-0">
          <div role={failed ? "alert" : "status"} aria-live="polite">
            <h2 className="text-xl font-semibold">{!online ? "You’re offline" : copy[status].title}</h2>
            <p className="text-muted-foreground mt-2">{!online ? "Reconnect to the internet to continue with your wallet." : copy[status].detail}</p>
            {online && failed && error && <p className="text-sm mt-3 break-words">{error}</p>}
            {online && slow && <p className="text-sm mt-3">This is taking longer than usual. {status === "creating" ? "Setup is still pending; no wallet is ready yet." : "You can keep waiting or try again."}</p>}
          </div>
          <div className="flex flex-wrap gap-3 mt-5">
            {canRetry && <Button onClick={() => { setSlow(false); setAttempt((v) => v + 1); retry(); }}><RefreshCw aria-hidden="true" />Retry wallet connection</Button>}
            {online && slow && status === "account" && <Button variant="outline" onClick={() => window.location.reload()}><RefreshCw aria-hidden="true" />Reload page</Button>}
            <Button variant="outline" asChild><Link to="/explore">Back to Explore</Link></Button>
          </div>
          <p className="text-sm text-muted-foreground mt-5">Your THESIS account and research remain available.</p>
        </div>
      </div>
    </section>
  );
}

export function WalletConnected() {
  return <p role="status" className="flex items-center gap-2 text-sm text-positive mb-5"><CheckCircle2 size={16} aria-hidden="true" />Wallet connected</p>;
}