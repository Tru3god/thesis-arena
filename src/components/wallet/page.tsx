import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode/lib/browser.js";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Copy,
  RefreshCw,
  Settings,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { SiteLayout } from "@/components/thesis-ui";
import { useSession } from "@/hooks/use-session";
import {
  NETWORKS,
  networkNames,
  displayAmount,
  type Network,
  type TransferQuote,
  type WalletAsset,
} from "@/lib/wallet/networks";
import {
  walletBalances,
  walletHistory,
  quoteTransfer,
  requestWalletReauth,
  verifyWalletReauth,
  checkWalletReauth,
  walletTransactionStatus,
} from "@/lib/wallet/functions";
import type { WalletResult } from "@/lib/wallet/errors";
import { useThesisWallet } from "./context";
async function value<T>(p: Promise<WalletResult<T>>) {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
type Pending = {
  network: Network;
  hash: string;
  status: "pending" | "confirmed" | "failed";
  time: number;
};
function storageRead<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function storageWrite(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* Wallet operations work without local storage. */
  }
}
export function WalletPage() {
  const { user, ready } = useSession();
  return (
    <SiteLayout>
      <section className="container-wide py-8 sm:py-12">
        <span className="eyebrow">YOUR THESIS ACCOUNT</span>
        <h1 className="text-4xl font-semibold my-3 flex items-center gap-3">
          <Wallet aria-hidden="true" />
          Your wallet
        </h1>
        <p className="quiet-copy mb-6">One place for your assets across Solana and EVM networks.</p>
        {!ready ? (
          <p>Checking your account…</p>
        ) : !user ? (
          <Button asChild>
            <Link to="/auth" search={{ next: "/wallet" }}>
              Sign in to THESIS
            </Link>
          </Button>
        ) : (
          <AccountWallet key={user.id} userId={user.id} />
        )}
      </section>
    </SiteLayout>
  );
}
function AccountWallet({ userId }: { userId: string }) {
  const wallet = useThesisWallet(),
    client = useQueryClient();
  const [network, setNetwork] = useState<Network>("solana"),
    [dialog, setDialog] = useState<"receive" | "send" | "settings" | null>(null),
    [notice, setNotice] = useState(""),
    [transferBusy, setTransferBusy] = useState(false);
  const [tokens, setTokens] = useState<Record<string, string[]>>({}),
    [pending, setPending] = useState<Pending[]>([]),
    [importToken, setImportToken] = useState("");
  const config = NETWORKS[network],
    address = wallet.addresses[config.family];
  useEffect(() => {
    setTokens(storageRead(`thesis:wallet-tokens:${userId}`, {}));
    const rows = storageRead<Pending[]>(`thesis:wallet-transactions:${userId}`, []);
    setPending(
      rows
        .filter(
          (r) =>
            networkNames.includes(r.network) &&
            /^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{64,88})$/.test(r.hash) &&
            ["pending", "confirmed", "failed"].includes(r.status),
        )
        .slice(0, 20),
    );
  }, [userId]);
  const assets = useQuery({
    queryKey: ["wallet-assets", userId, network, address, tokens[network]],
    queryFn: () =>
      value(walletBalances({ data: { network, tokens: (tokens[network] ?? []).slice(0, 20) } })),
    enabled: wallet.status === "ready" && !!address,
    refetchInterval: 30000,
    gcTime: 0,
    retry: false,
  });
  const history = useQuery({
    queryKey: ["wallet-history", userId, network, address],
    queryFn: () => value(walletHistory({ data: { network } })),
    enabled: wallet.status === "ready" && !!address,
    refetchInterval: 30000,
    gcTime: 0,
    retry: false,
  });
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const updates = await Promise.all(
        pending
          .filter((p) => p.status === "pending")
          .map(async (p) => {
            try {
              const r = await walletTransactionStatus({
                data: { network: p.network, hash: p.hash },
              });
              return r.ok ? { ...p, status: r.value } : p;
            } catch {
              return p;
            }
          }),
      );
      if (!active || !updates.some((p) => p.status !== "pending")) return;
      setPending((rows) => {
        const next = rows.map(
          (p) => updates.find((u) => u.hash === p.hash && u.network === p.network) ?? p,
        );
        storageWrite(`thesis:wallet-transactions:${userId}`, next);
        return next;
      });
      void client.invalidateQueries({ queryKey: ["wallet-assets", userId] });
      void client.invalidateQueries({ queryKey: ["wallet-history", userId] });
    };
    if (wallet.status === "ready" && pending.some((p) => p.status === "pending")) {
      void refresh();
      const timer = setInterval(() => void refresh(), 7000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }
    return () => {
      active = false;
    };
  }, [pending, userId, wallet.status, client]);
  async function copy() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setNotice("Address copied.");
    } catch {
      setNotice("Could not copy. Select and copy the address below.");
    }
  }
  if (wallet.status !== "ready")
    return (
      <div className="rounded-xl border p-6" role="status">
        <h2 className="text-xl font-semibold">
          {wallet.status === "creating"
            ? "Creating your wallets…"
            : wallet.status === "connecting"
              ? "Connecting securely…"
              : wallet.status === "unconfigured"
                ? "Wallet setup required"
                : "Wallet connection needs attention"}
        </h2>
        {(wallet.status === "failed" || wallet.status === "unconfigured") && (
          <p className="my-3 quiet-copy">{wallet.error}</p>
        )}
        {wallet.status === "failed" && (
          <Button onClick={wallet.retry}>Retry wallet connection</Button>
        )}
        <p className="quiet-copy mt-3">Your THESIS account and research remain available.</p>
      </div>
    );
  const entries = [
    ...pending
      .filter((p) => p.network === network)
      .map((p) => ({ ...p, direction: "sent" as const })),
    ...(history.data ?? []),
  ]
    .filter((p, i, a) => a.findIndex((v) => v.hash === p.hash) === i)
    .slice(0, 30);
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-xl border bg-card p-5 sm:p-7 min-w-0">
          <label className="block text-sm font-medium" htmlFor="wallet-network">
            Network
          </label>
          <select
            id="wallet-network"
            disabled={transferBusy}
            value={network}
            onChange={(e) => {
              setNetwork(e.target.value as Network);
              setDialog(null);
              setNotice("");
            }}
            className="w-full sm:w-auto border rounded-md bg-background px-3 py-2 mt-2 mb-6"
          >
            {networkNames.map((n) => (
              <option key={n} value={n}>
                {NETWORKS[n].name}
              </option>
            ))}
          </select>
          <p className="quiet-copy text-sm">Native balance</p>
          <p className="text-3xl sm:text-4xl font-semibold my-3 break-all">
            {assets.isPending
              ? "Loading…"
              : assets.isError
                ? "Unavailable"
                : `${displayAmount(assets.data?.assets[0]?.balance ?? "0", config.decimals)} ${config.symbol}`}
          </p>
          <p className="quiet-copy text-sm mb-2">{config.name} address</p>
          <code className="block break-all rounded-md bg-muted p-3 text-sm select-all">
            {address}
          </code>
          <div className="flex flex-wrap gap-2 mt-4">
            <Button variant="outline" onClick={() => void copy()}>
              <Copy size={16} />
              Copy address
            </Button>
            <Button variant="outline" onClick={() => setDialog("receive")}>
              <ArrowDownLeft size={16} />
              Receive
            </Button>
            <Button onClick={() => setDialog("send")} disabled={assets.isPending || assets.isError}>
              <ArrowUpRight size={16} />
              Send
            </Button>
            <Button variant="ghost" onClick={() => setDialog("settings")}>
              <Settings size={16} />
              Settings
            </Button>
          </div>
          <p className="quiet-copy text-sm mt-4">
            Use {config.name} mainnet only. Solana and EVM addresses are different. Sending on
            another network can lose assets.
          </p>
          <p role="status" className="mt-2">
            {notice}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-5 min-w-0">
          <div className="flex justify-between gap-3">
            <h2 className="font-semibold text-xl">Assets</h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh balances"
              onClick={() => void assets.refetch()}
            >
              <RefreshCw size={17} />
            </Button>
          </div>
          {assets.isPending ? (
            <p className="my-4">Loading balances…</p>
          ) : assets.isError ? (
            <p role="alert" className="my-4">
              {assets.error.message}
            </p>
          ) : (
            <>
              <ul className="divide-y">
                {assets.data?.assets.map((a) => (
                  <li key={a.id} className="py-3">
                    <div className="flex justify-between gap-3">
                      <span>{a.symbol}</span>
                      <strong className="break-all text-right">
                        {displayAmount(a.balance, a.decimals)}
                      </strong>
                    </div>
                    {a.id !== "native" && (
                      <code className="block text-xs break-all quiet-copy">{a.source ?? a.id}</code>
                    )}
                    {!a.supported && (
                      <p className="text-sm quiet-copy">Unsupported token for sending</p>
                    )}
                  </li>
                ))}
              </ul>
              {assets.data?.warnings.map((w) => (
                <p key={w} role="alert" className="text-sm mt-2">
                  {w}
                </p>
              ))}
            </>
          )}
          {network !== "solana" && (
            <form
              className="mt-4 grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^0x[0-9a-fA-F]{40}$/.test(importToken))
                  return setNotice("Enter a valid ERC-20 contract address.");
                const next = {
                  ...tokens,
                  [network]: [...new Set([...(tokens[network] ?? []), importToken])].slice(0, 20),
                };
                setTokens(next);
                storageWrite(`thesis:wallet-tokens:${userId}`, next);
                setImportToken("");
              }}
            >
              <label htmlFor="wallet-token" className="text-sm">
                Track an ERC-20 token
              </label>
              <input
                id="wallet-token"
                value={importToken}
                onChange={(e) => setImportToken(e.target.value.trim())}
                placeholder="Contract address on this network"
                className="border rounded p-2 bg-background text-sm"
              />
              <Button variant="outline" type="submit">
                Add token
              </Button>
              <p className="text-xs quiet-copy">
                Only standard ERC-20 transfers are supported. Verify the contract independently.
              </p>
            </form>
          )}
        </div>
      </div>
      <section className="rounded-xl border p-5 my-5">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-semibold">Transaction history</h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh transactions"
            onClick={() => void history.refetch()}
          >
            <RefreshCw size={17} />
          </Button>
        </div>
        {history.isPending && <p className="my-3">Loading transactions…</p>}
        {history.isError && (
          <p role="alert" className="quiet-copy my-3">
            {history.error.message}
          </p>
        )}
        {history.isSuccess && !entries.length && (
          <p className="quiet-copy my-3">No transactions found on this network.</p>
        )}
        <ul className="divide-y">
          {entries.map((p) => (
            <li key={p.hash} className="py-3 flex flex-wrap gap-3 justify-between">
              <a
                className="text-sm underline break-all"
                href={`${config.explorer}/tx/${p.hash}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {p.direction} · {p.hash.slice(0, 12)}…{p.hash.slice(-8)}
              </a>
              <span className="text-sm capitalize">{p.status}</span>
              {p.time && (
                <span className="quiet-copy text-xs">
                  {new Date(p.time * 1000).toLocaleString()}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="quiet-copy text-xs mt-3">
          Status is verified on-chain. Indexers may take time to show incoming activity; EVM history
          lists direct transactions. Open the explorer for complete token/internal-transfer history.
        </p>
      </section>
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !transferBusy) setDialog(null);
        }}
      >
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (transferBusy) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (transferBusy) e.preventDefault();
          }}
          className="max-h-[90dvh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {dialog === "receive"
                ? `Receive on ${config.name}`
                : dialog === "settings"
                  ? "Wallet settings"
                  : "Send assets"}
            </DialogTitle>
            <DialogDescription>
              {dialog === "receive"
                ? "Only send assets on the selected network."
                : dialog === "settings"
                  ? "You control your wallet. Export uses Privy's secure interface."
                  : "Review the recipient, amount and network fee before signing."}
            </DialogDescription>
          </DialogHeader>
          {dialog === "receive" && address && (
            <Receive
              key={`${network}:${address}`}
              network={network}
              address={address}
              copy={copy}
            />
          )}{" "}
          {dialog === "settings" && address && (
            <Export key={`${network}:${address}`} network={network} address={address} />
          )}{" "}
          {dialog === "send" && address && (
            <Send
              key={`${network}:${address}`}
              userId={userId}
              network={network}
              assets={assets.data?.assets ?? []}
              onBusy={setTransferBusy}
              onSent={(hash) => {
                const rows = [
                  {
                    network,
                    hash,
                    status: "pending" as const,
                    time: Math.floor(Date.now() / 1000),
                  },
                  ...pending,
                ].slice(0, 20);
                setPending(rows);
                storageWrite(`thesis:wallet-transactions:${userId}`, rows);
                setNotice("Transaction submitted. Waiting for confirmation.");
                setDialog(null);
                void assets.refetch();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
function Receive({
  network,
  address,
  copy,
}: {
  network: Network;
  address: string;
  copy: () => Promise<void>;
}) {
  const [qr, setQr] = useState(""),
    [error, setError] = useState(false);
  // Encode only the exact receiving address. The selected mainnet is explicitly labelled alongside it.
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(address, { width: 256, margin: 3, errorCorrectionLevel: "M" })
      .then((s) => {
        if (active) setQr(s);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [address]);
  return (
    <div className="grid gap-4">
      {qr ? (
        <img
          src={qr}
          width={256}
          height={256}
          className="mx-auto rounded"
          alt={`${NETWORKS[network].name} receiving address QR code`}
        />
      ) : (
        <p>
          {error ? "Could not generate QR code. Use the address below." : "Generating QR code…"}
        </p>
      )}
      <strong className="text-center">{NETWORKS[network].name} mainnet</strong>
      <code className="break-all select-all border rounded p-3 text-sm">{address}</code>
      <Button onClick={() => void copy()}>
        <Copy size={16} />
        Copy address
      </Button>
    </div>
  );
}
function Reauthenticate({
  userId,
  onVerified,
}: {
  userId: string;
  onVerified: (expires: number) => void;
}) {
  const pendingKey = `thesis-wallet-reauth:${userId}`;
  const [requestedAt, setRequestedAt] = useState(() => storageRead<number>(pendingKey, 0)),
    [sent, setSent] = useState(() => storageRead<number>(pendingKey, 0) > Date.now() - 3600000),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Verification failed.");
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <div className="rounded border p-3 grid gap-3">
      <p className="text-sm">
        <ShieldCheck className="inline mr-1" size={16} />
        Verify your THESIS email again to continue.
      </p>
      {!sent ? (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              const result = await value(
                requestWalletReauth({ data: { redirectUrl: `${window.location.origin}/wallet` } }),
              );
              setRequestedAt(result.requestedAt);
              storageWrite(pendingKey, result.requestedAt);
              if (alive.current) setSent(true);
            })
          }
        >
          {busy ? "Sending…" : "Send verification email"}
        </Button>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm">
            Open the new login link in your email, then return to Wallet → Settings, confirm the
            warning and check verification. Nothing is exported automatically.
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const result = await value(checkWalletReauth({ data: { requestedAt } }));
                if (result.userId !== userId) throw new Error("Account changed. Sign in again.");
                if (alive.current) onVerified(result.expires);
              })
            }
          >
            {busy ? "Checking…" : "Check verification"}
          </Button>
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const result = await value(verifyWalletReauth({ data: { code } }));
                if (result.userId !== userId) throw new Error("Account changed. Sign in again.");
                if (alive.current) {
                  setCode("");
                  onVerified(result.expires);
                }
              });
            }}
          >
            <label htmlFor="wallet-code">Email verification code (if included)</label>
            <input
              id="wallet-code"
              autoComplete="one-time-code"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              pattern="[0-9]{6,10}"
              maxLength={10}
              required
              className="border rounded bg-background p-2"
            />
            <Button disabled={busy} type="submit">
              {busy ? "Verifying…" : "Verify identity"}
            </Button>
            <Button disabled={busy} type="button" variant="ghost" onClick={() => setSent(false)}>
              Request a new email
            </Button>
          </form>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
function Export({ network, address }: { network: Network; address: string }) {
  const wallet = useThesisWallet();
  const [open, setOpen] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [returned, setReturned] = useState(false);
  const lock = useRef(false);
  function closeWarning() {
    setOpen(false);
    setConfirmed(false);
  }
  return (
    <div className="grid gap-4">
      <code className="text-xs break-all">{address}</code>
      <p className="quiet-copy text-sm">
        Export this {NETWORKS[network].name} wallet through Privy's secure interface. THESIS never
        receives your private key.
      </p>
      <Button
        disabled={busy}
        onClick={() => {
          setError("");
          setConfirmed(false);
          setReturned(false);
          setOpen(true);
        }}
      >
        Export Private Key
      </Button>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setError("");
          try {
            await wallet.manageSecurity();
          } catch {
            setError("Could not open optional wallet security settings.");
          }
        }}
      >
        Optional wallet security
      </Button>
      <p className="quiet-copy text-sm">
        Passkeys and authenticator protection are optional and managed through Privy.
      </p>
      {returned && (
        <div className="grid gap-2">
          <p className="text-sm">Secure export window closed. You are back in wallet settings.</p>
          <Button variant="outline" onClick={() => setReturned(false)}>
            Back to wallet settings
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setConfirmed(false);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle aria-hidden="true" className="text-destructive" size={20} />
              Reveal your private key
            </DialogTitle>
            <DialogDescription>
              Your private key gives complete control over this wallet. Anyone who obtains it can
              access and move your assets.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            THESIS cannot recover your wallet or reverse transactions if your private key is lost,
            stolen, or exposed.
          </p>
          <p className="text-sm">
            Never share your private key with anyone and never enter it into an untrusted website.
          </p>
          <p className="quiet-copy text-sm">
            Privy displays the{" "}
            {NETWORKS[network].family === "solana"
              ? "Solana private key in Base58 format"
              : "EVM private key in hexadecimal format"}{" "}
            in its secure export window. Close that window when finished to return to wallet
            settings.
          </p>
          <label className="flex gap-2 items-start">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span className="text-sm">
              I understand that anyone with this private key can access and move my assets.
            </span>
          </label>
          <Button
            variant="destructive"
            disabled={!confirmed || busy}
            onClick={async () => {
              if (!confirmed || lock.current) return;
              lock.current = true;
              setBusy(true);
              closeWarning();
              try {
                // Only Privy's official iframe handles the credential; never capture its value.
                await wallet.exportWallet(NETWORKS[network].family, address);
              } catch {
                setError(
                  "Wallet export was cancelled or could not be completed. Try again when ready.",
                );
              } finally {
                lock.current = false;
                setBusy(false);
                setReturned(true);
              }
            }}
          >
            Reveal Private Key
          </Button>
          <Button variant="outline" onClick={closeWarning}>
            Cancel
          </Button>
        </DialogContent>
      </Dialog>
      {busy && <p role="status">Privy's secure export is open. Close its window when finished.</p>}
    </div>
  );
}
function Send({
  userId,
  network,
  assets,
  onSent,
  onBusy,
}: {
  userId: string;
  network: Network;
  assets: WalletAsset[];
  onBusy: (v: boolean) => void;
  onSent: (hash: string) => void;
}) {
  const wallet = useThesisWallet(),
    [asset, setAsset] = useState("native"),
    [recipient, setRecipient] = useState(""),
    [amount, setAmount] = useState(""),
    [quote, setQuote] = useState<TransferQuote | null>(null),
    [expires, setExpires] = useState(0),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return (
    <div className="grid gap-3">
      {!quote ? (
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (lock.current) return;
            lock.current = true;
            setBusy(true);
            onBusy(true);
            setError("");
            try {
              const q = await value(
                quoteTransfer({ data: { network, asset, recipient: recipient.trim(), amount } }),
              );
              if (alive.current) setQuote(q);
            } catch (e) {
              if (alive.current)
                setError(e instanceof Error ? e.message : "Could not estimate this transfer.");
            } finally {
              lock.current = false;
              onBusy(false);
              if (alive.current) setBusy(false);
            }
          }}
        >
          <p className="font-medium">{NETWORKS[network].name} mainnet</p>
          <label htmlFor="send-asset">Asset</label>
          <select
            id="send-asset"
            value={asset}
            onChange={(e) => setAsset(e.target.value)}
            className="border rounded bg-background p-2"
          >
            {assets
              .filter((a) => a.supported)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.symbol} ({displayAmount(a.balance, a.decimals)})
                </option>
              ))}
          </select>
          <label htmlFor="send-recipient">Recipient wallet address</label>
          <input
            id="send-recipient"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            autoComplete="off"
            required
            className="border rounded bg-background p-2"
          />
          <label htmlFor="send-amount">Amount</label>
          <input
            id="send-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            required
            className="border rounded bg-background p-2"
          />
          <Button type="submit" disabled={busy}>
            {busy ? "Estimating network fee…" : "Review transfer"}
          </Button>
        </form>
      ) : (
        <>
          <dl className="grid gap-2 text-sm">
            <dt>Network</dt>
            <dd className="font-semibold">{NETWORKS[network].name} mainnet</dd>
            <dt>To</dt>
            <dd className="break-all font-mono">{quote.recipient}</dd>
            <dt>Amount</dt>
            <dd className="font-semibold">
              {quote.amount} {quote.symbol}
            </dd>
            <dt>Estimated network fee</dt>
            <dd>
              {displayAmount(quote.fee, NETWORKS[network].decimals)} {NETWORKS[network].symbol}
            </dd>
            {quote.rent !== "0" && (
              <>
                <dt>Recipient token-account rent</dt>
                <dd>{displayAmount(quote.rent, 9)} SOL</dd>
              </>
            )}
          </dl>
          <p className="quiet-copy text-xs">
            Fees can change before signing. Privy's confirmation shows the final request. Transfers
            cannot be undone.
          </p>
          <Reauthenticate
            userId={userId}
            onVerified={(expiry) => {
              setExpires(0);
              setConfirmed(false);
              setBusy(true);
              onBusy(true);
              void value(
                quoteTransfer({ data: { network, asset, recipient: recipient.trim(), amount } }),
              )
                .then((fresh) => {
                  if (alive.current) {
                    setQuote(fresh);
                    setExpires(expiry);
                    setError("");
                  }
                })
                .catch(() => {
                  if (alive.current)
                    setError("Could not refresh the fee estimate. Review the transfer again.");
                })
                .finally(() => {
                  onBusy(false);
                  if (alive.current) setBusy(false);
                });
            }}
          />
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span className="text-sm">I checked the recipient, asset, amount and network.</span>
          </label>
          <Button
            disabled={!confirmed || !expires || busy}
            onClick={async () => {
              if (lock.current) return;
              if (!confirmed || expires < Date.now() || quote.expires < Date.now())
                return setError("Verification or fee estimate expired. Review the transfer again.");
              lock.current = true;
              setBusy(true);
              onBusy(true);
              setError("");
              setExpires(0);
              try {
                const hash = await wallet.send(quote);
                if (alive.current) onSent(hash);
              } catch {
                if (alive.current)
                  setError(
                    "Transfer cancelled or not confirmed by the provider. Check transaction history before retrying; a submitted transfer may still confirm.",
                  );
              } finally {
                lock.current = false;
                onBusy(false);
                if (alive.current) setBusy(false);
              }
            }}
          >
            {busy ? "Awaiting your signature…" : "Confirm and sign transfer"}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setQuote(null);
              setExpires(0);
              setConfirmed(false);
              setError("");
            }}
          >
            Back / refresh estimate
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
