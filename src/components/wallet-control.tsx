import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { Button } from "./ui/button";
import { walletStatus } from "@/lib/checkout.functions";
import { useEmbeddedWallet } from "./embedded-wallet-context";
export function WalletControl({ userId }: { userId: string }) {
  const wallet = useEmbeddedWallet();
  const status = useQuery({
    queryKey: ["commerce-wallet", userId],
    queryFn: () => walletStatus(),
    enabled: wallet.ready && !!wallet.address,
    gcTime: 0,
    retry: false,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet action failed.");
    } finally {
      setBusy(false);
    }
  }
  const differs =
    !!status.data?.wallet && !!wallet.address && status.data.wallet !== wallet.address;
  return (
    <section className="rounded-lg border p-4 my-5" aria-label="Research wallet">
      <h3 className="flex items-center gap-2 font-semibold">
        <Wallet size={18} /> Research wallet
      </h3>
      <p className="quiet-copy my-2">
        Your user-owned Solana wallet. Export through Privy’s secure window; THESIS never requests
        your private key.
      </p>
      {wallet.address && <p className="font-mono text-sm break-all my-2">{wallet.address}</p>}
      {!wallet.ready && !wallet.error && (
        <p className="quiet-copy">Preparing your embedded wallet…</p>
      )}
      {(error || wallet.error) && <p role="alert">{error || wallet.error}</p>}
      {differs && (
        <p role="alert">
          Your account has a different verified wallet. Existing payment records are preserved.
          Wallet migration is required before purchases.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {wallet.error && wallet.retryAuth && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await wallet.retryAuth!();
              })
            }
          >
            Retry wallet login
          </Button>
        )}
        {!wallet.address ? (
          <Button
            variant="outline"
            disabled={busy || !wallet.ready}
            onClick={() => run(wallet.activate)}
          >
            Create wallet
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(wallet.address!);
                  setCopied(true);
                })
              }
            >
              {copied ? "Copied" : "Copy address"}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !wallet.ready}
              onClick={() => run(wallet.exportWallet)}
            >
              Export wallet
            </Button>
            <Button
              variant="outline"
              disabled={
                busy ||
                !wallet.ready ||
                differs ||
                status.isPending ||
                status.isError ||
                status.data?.configured === false
              }
              onClick={() =>
                run(async () => {
                  await wallet.prove();
                  await status.refetch();
                })
              }
            >
              Verify wallet
            </Button>
          </>
        )}
      </div>
      <p className="quiet-copy mt-2">
        Verification signs a message and does not move funds. Export only in private; anyone with
        your key can control your wallet.
      </p>
      {status.data?.configured === false && (
        <p className="quiet-copy mt-2">Payment verification is not yet configured.</p>
      )}
      {status.isError && (
        <>
          <p role="alert">
            Payment verification status is unavailable. Your embedded wallet can still be created or
            exported.
          </p>
          <Button
            variant="outline"
            disabled={busy || status.isFetching}
            onClick={() => run(() => status.refetch())}
          >
            Retry payment status
          </Button>
        </>
      )}
    </section>
  );
}
