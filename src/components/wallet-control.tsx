import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { Button } from "./ui/button";
import { walletStatus } from "@/lib/checkout.functions";
import { proveConnectedWallet } from "@/lib/solana-wallet";
export function WalletControl({ userId }: { userId: string }) {
  const status = useQuery({
    queryKey: ["commerce-wallet", userId],
    queryFn: () => walletStatus(),
    gcTime: 0,
    retry: false,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section className="rounded-lg border p-4 my-5" aria-label="Research wallet">
      <h3 className="flex items-center gap-2 font-semibold">
        <Wallet size={18} /> Research wallet
      </h3>
      <p className="quiet-copy my-2">
        {status.isPending
          ? "Loading wallet…"
          : status.isError
            ? "Could not load your wallet."
            : status.data?.wallet
              ? `Verified: ${status.data.wallet.slice(0, 6)}…${status.data.wallet.slice(-6)}`
              : "Connect your own Solana wallet for research purchases and creator payments."}
      </p>
      {status.data?.configured === false && (
        <p className="quiet-copy">Wallet connection is being prepared.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <Button
        variant="outline"
        disabled={busy || status.isPending || status.data?.configured === false}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await proveConnectedWallet();
            await status.refetch();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Wallet verification failed.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy
          ? "Verifying…"
          : status.data?.wallet
            ? "Verify connected wallet"
            : "Connect and verify"}
      </Button>
      <p className="quiet-copy mt-2">
        Phantom is supported. Verification signs a message and does not move funds.
      </p>
    </section>
  );
}
