import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { memoCheckSchema } from "@/lib/wallet/memo-check";
import { prepareWalletMemoCheck, verifyWalletMemoCheck } from "@/lib/wallet/memo-check.functions";
import { useThesisWallet } from "./context";

const receiptSchema = z.object({
  check: memoCheckSchema,
  phase: z.enum(["prepared", "submitted", "verified", "failed", "unknown"]),
  signature: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
    .optional(),
});
type Receipt = z.infer<typeof receiptSchema>;
export function WalletMemoCheck({ address }: { address: string }) {
  const wallet = useThesisWallet();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [consent, setConsent] = useState(false),
    [loaded, setLoaded] = useState(false);
  const lock = useRef(false);
  const key = `thesis:devnet-memo-check:${address}`;
  useEffect(() => {
    try {
      const parsed = receiptSchema.safeParse(JSON.parse(localStorage.getItem(key) || "null"));
      if (parsed.success && parsed.data.check.address === address) setReceipt(parsed.data);
    } catch {
      /* A wallet check does not require browser storage. */
    }
    setLoaded(true);
  }, [key, address]);
  function save(next: Receipt) {
    setReceipt(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Keep the visible receipt. */
    }
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet check could not complete.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!wallet.sendDevnetMemoCheck) return null;
  const unresolved = receipt?.phase === "submitted" || receipt?.phase === "unknown";
  return (
    <details className="rounded-xl border bg-card p-5 my-5">
      <summary className="cursor-pointer font-medium">Test Solana signing on devnet</summary>
      <p className="quiet-copy mt-3">
        Record a short test message using devnet test SOL for the network fee. This check does not
        transfer tokens or anchor a thesis. Your wallet approval is required.
      </p>
      <p className="mt-2">
        Add devnet test SOL to <code className="break-all">{address}</code> using the{" "}
        <a className="underline" href="https://faucet.solana.com/" target="_blank" rel="noreferrer">
          Solana faucet
        </a>
        .
      </p>
      {!unresolved && (
        <Button
          className="mt-3"
          disabled={!loaded || busy}
          onClick={() =>
            void run(async () => {
              const r = await prepareWalletMemoCheck();
              if (!r.ok) throw new Error(r.error);
              if (r.value.address !== address)
                throw new Error("Wallet changed. Reopen your wallet.");
              save({ check: r.value, phase: "prepared" });
              setConsent(false);
            })
          }
        >
          Prepare devnet check
        </Button>
      )}
      {receipt && (
        <div className="mt-3 space-y-3">
          <p className="break-all">
            Message: <code>{receipt.check.memo}</code>
          </p>
          <p>Estimated fee: {receipt.check.feeLamports / 1e9} devnet SOL.</p>
          <p role="status">
            {receipt.phase === "verified"
              ? "Verified: finalized on devnet with your wallet as signer and the exact test message."
              : receipt.phase === "submitted"
                ? "Submitted. Check confirmation below."
                : receipt.phase === "unknown"
                  ? "Submission is uncertain. Check your devnet activity before starting another check."
                  : receipt.phase === "failed"
                    ? "The devnet transaction failed."
                    : "Prepared. Review the message and fee before signing."}
          </p>
          {receipt.phase === "prepared" && (
            <>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                I approve this devnet memo and test SOL fee.
              </label>
              <Button
                disabled={!consent || busy}
                onClick={() =>
                  void run(async () => {
                    if (receipt.check.expires <= Date.now())
                      throw new Error("The check expired. Prepare again.");
                    // Preserve uncertain submission before opening Privy; never automatically resend.
                    save({ ...receipt, phase: "unknown" });
                    setConsent(false);
                    try {
                      const signature = await wallet.sendDevnetMemoCheck!(receipt.check);
                      save({ ...receipt, phase: "submitted", signature });
                    } catch {
                      throw new Error(
                        "Signing or submission did not complete. Check devnet activity before retrying; a transaction may still have been submitted.",
                      );
                    }
                  })
                }
              >
                Approve and sign devnet memo
              </Button>
            </>
          )}
          {receipt.signature && (
            <>
              <a
                className="underline block break-all"
                href={`https://explorer.solana.com/tx/${receipt.signature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
              >
                View devnet transaction
              </a>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await verifyWalletMemoCheck({
                      data: { signature: receipt.signature!, memo: receipt.check.memo },
                    });
                    if (!r.ok) throw new Error(r.error);
                    if (r.value.status === "pending") {
                      setError(
                        "Still waiting for devnet finalization. Check confirmation again shortly.",
                      );
                      return;
                    }
                    save({ ...receipt, phase: r.value.status });
                  })
                }
              >
                Check devnet confirmation
              </Button>
            </>
          )}
          {receipt.phase === "unknown" && (
            <>
              <a
                className="underline block"
                href={`https://explorer.solana.com/address/${address}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
              >
                Inspect wallet activity on devnet
              </a>
              <Button
                disabled={busy}
                onClick={() => {
                  setReceipt(null);
                  try {
                    localStorage.removeItem(key);
                  } catch {
                    /* No stored receipt. */
                  }
                }}
              >
                I checked activity — start a new check
              </Button>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3">
          {error}
        </p>
      )}
    </details>
  );
}
