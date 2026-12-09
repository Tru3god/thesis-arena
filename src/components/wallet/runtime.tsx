import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  PrivyProvider,
  usePrivy,
  useSubscribeToJwtAuthWithFlag,
  useWallets,
  useCreateWallet,
  useExportWallet,
  useSendTransaction,
  useMfaEnrollment,
  useSigners,
  type PrivyClientConfig,
} from "@privy-io/react-auth";
import {
  useWallets as useSolanaWallets,
  useCreateWallet as useCreateSolanaWallet,
  useExportWallet as useExportSolanaWallet,
  useSignAndSendTransaction,
  useSignTransaction,
} from "@privy-io/react-auth/solana";
import {
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  getBase58Decoder,
  getBase64Encoder,
  getBase64Decoder,
} from "@solana/kit";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { NETWORKS, type TransferQuote, type Family } from "@/lib/wallet/networks";
import { syncWallets } from "@/lib/wallet/functions";
import { useTheme } from "@/components/theme-provider";
import { WalletContext, type WalletState } from "./context";
import { anchorBytes, anchorQuoteSchema } from "@/lib/thesis-anchor";
import { memoCheckBytes, memoCheckSchema } from "@/lib/wallet/memo-check";
export function WalletRuntime({
  appId,
  userId,
  children,
}: {
  appId: string;
  userId: string;
  children: ReactNode;
}) {
  const { resolved } = useTheme();
  const solRpc = import.meta.env["VITE_WALLET_SOLANA_RPC_URL"] || NETWORKS.solana.rpc;
  const solWss = import.meta.env["VITE_WALLET_SOLANA_WS_URL"] || "wss://solana-rpc.publicnode.com";
  const config = useMemo<PrivyClientConfig>(
    () => ({
      appearance: {
        theme: resolved,
        accentColor: "#b64b2d" as const,
        walletChainType: "ethereum-and-solana" as const,
      },
      embeddedWallets: {
        ethereum: { createOnLogin: "off" as const },
        solana: { createOnLogin: "off" as const },
      },
      supportedChains: [
        NETWORKS.ethereum.chain,
        NETWORKS.base.chain,
        NETWORKS.bnb.chain,
        NETWORKS.polygon.chain,
      ].map((c) => ({
        id: c.id,
        name: c.name,
        nativeCurrency: c.nativeCurrency,
        rpcUrls: c.rpcUrls,
        blockExplorers: c.blockExplorers,
      })),
      defaultChain: {
        id: NETWORKS.base.chain.id,
        name: NETWORKS.base.chain.name,
        nativeCurrency: NETWORKS.base.chain.nativeCurrency,
        rpcUrls: NETWORKS.base.chain.rpcUrls,
        blockExplorers: NETWORKS.base.chain.blockExplorers,
      },
      solana: {
        // Privy's RPC type includes test-cluster methods such as requestAirdrop.
        // This mainnet adapter uses only standard signing/broadcast/subscription methods.
        rpcs: {
          "solana:devnet": {
            rpc: createSolanaRpc("https://api.devnet.solana.com"),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.devnet.solana.com"),
          },
          "solana:mainnet": {
            rpc: createSolanaRpc(String(solRpc)),
            rpcSubscriptions: createSolanaRpcSubscriptions(String(solWss)),
          },
        } as NonNullable<NonNullable<PrivyClientConfig["solana"]>["rpcs"]>,
      },
    }),
    [solRpc, solWss, resolved],
  );
  return (
    <PrivyProvider
      appId={appId}
      {...(import.meta.env["VITE_PRIVY_CLIENT_ID"]
        ? { clientId: import.meta.env["VITE_PRIVY_CLIENT_ID"] }
        : {})}
      config={config}
    >
      <WalletBridge key={userId} userId={userId}>
        {children}
      </WalletBridge>
    </PrivyProvider>
  );
}
function WalletBridge({ userId, children }: { userId: string; children: ReactNode }) {
  const { ready: sessionReady, user: thesisUser } = useSession();
  const { ready, authenticated, user } = usePrivy(),
    evm = useWallets(),
    solana = useSolanaWallets();
  const { showMfaEnrollmentModal } = useMfaEnrollment();
  const { addSigners } = useSigners();
  const { createWallet: createEvm } = useCreateWallet(),
    { createWallet: createSolana } = useCreateSolanaWallet();
  const { exportWallet: exportEvm } = useExportWallet(),
    { exportWallet: exportSolana } = useExportSolanaWallet();
  const { signTransaction: signBountyTransaction } = useSignTransaction();
  const { sendTransaction } = useSendTransaction(),
    { signAndSendTransaction } = useSignAndSendTransaction();
  const [error, setError] = useState(""),
    [status, setStatus] = useState<WalletState["status"]>("connecting"),
    [attempt, setAttempt] = useState(0),
    [linked, setLinked] = useState<Partial<Record<Family, string>>>({});
  const blocked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const lock = useRef(false),
    current = useRef(thesisUser?.id);
  current.current = thesisUser?.id;
  const getExternalJwt = useCallback(async () => {
    const { data, error: err } = await supabase.auth.getSession();
    if (err || data.session?.user.id !== userId || current.current !== userId) return undefined;
    return data.session.access_token;
  }, [userId]);
  const authError = useCallback(() => {
    blocked.current = true;
    setError(
      "Privy could not verify your THESIS login. Check the app's JWT integration and allowed origin, then retry.",
    );
    setStatus("failed");
  }, []);
  useSubscribeToJwtAuthWithFlag({
    enabled: !error,
    isAuthenticated: !!thesisUser && thesisUser.id === userId,
    isLoading: !sessionReady,
    getExternalJwt,
    onError: authError,
  });
  const matches = !!user?.linkedAccounts.some(
    (a) => a.type === "custom_auth" && a.customUserId === userId,
  );
  useEffect(() => {
    if (
      error ||
      !ready ||
      !authenticated ||
      !matches ||
      !evm.ready ||
      !solana.ready ||
      lock.current ||
      current.current !== userId
    )
      return;
    lock.current = true;
    setStatus("creating");
    void (async () => {
      try {
        if (
          !user?.linkedAccounts.some(
            (a) =>
              a.type === "wallet" && a.walletClientType === "privy" && a.chainType === "ethereum",
          )
        )
          await createEvm();
        if (!alive.current || blocked.current || current.current !== userId) return;
        if (
          !user?.linkedAccounts.some(
            (a) =>
              a.type === "wallet" && a.walletClientType === "privy" && a.chainType === "solana",
          )
        )
          await createSolana();
        if (!alive.current || blocked.current || current.current !== userId) return;
        const result = await syncWallets();
        if (!alive.current || blocked.current || current.current !== userId) return;
        if (!result.ok) {
          setError(result.error);
          setStatus("failed");
          return;
        }
        const addresses: Partial<Record<Family, string>> = {};
        result.value.forEach((w) => {
          addresses[w.family] = w.address;
        });
        if (!addresses.ethereum || !addresses.solana) {
          setError("Wallet creation is incomplete. Retry to create the missing wallet.");
          setStatus("failed");
          return;
        }
        setLinked(addresses);
        setStatus("ready");
      } catch {
        if (alive.current) {
          setError("Could not create or link your embedded wallets. Retry to finish setup.");
          setStatus("failed");
        }
      } finally {
        lock.current = false;
      }
    })();
    // Provider wallet arrays change during creation. Use the stable authenticated identity and explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, authenticated, matches, evm.ready, solana.ready, userId, attempt]);
  const assertOwner = async () => {
    const s = await supabase.auth.getUser();
    if (
      s.error ||
      s.data.user?.id !== userId ||
      current.current !== userId ||
      !matches ||
      blocked.current ||
      status !== "ready"
    )
      throw new Error("Sign in again before using your wallet.");
  };
  const send = async (q: TransferQuote) => {
    await assertOwner();
    if (
      q.expires < Date.now() ||
      linked[NETWORKS[q.network].family]?.toLowerCase() !== q.address.toLowerCase()
    )
      throw new Error("Estimate expired. Review the transfer again.");
    if (q.network === "solana") {
      const wallet = solana.wallets.find(
        (w) => w.standardWallet.name === "Privy" && w.address === q.address,
      );
      if (!wallet || !Array.isArray(q.transaction))
        throw new Error("Solana wallet is not available.");
      const result = await signAndSendTransaction({
        transaction: new Uint8Array(q.transaction),
        wallet,
        chain: "solana:mainnet",
        options: { sponsor: false, optimisticBroadcast: true, skipSimulation: false },
      });
      return getBase58Decoder().decode(result.signature);
    }
    const wallet = evm.wallets.find(
      (w) => w.walletClientType === "privy" && w.address.toLowerCase() === q.address.toLowerCase(),
    );
    if (!wallet || Array.isArray(q.transaction)) throw new Error("EVM wallet is not available.");
    await wallet.switchChain(NETWORKS[q.network].chainId);
    await assertOwner();
    const tx = q.transaction;
    return (
      await sendTransaction(
        {
          chainId: NETWORKS[q.network].chainId,
          to: tx.to,
          value: BigInt(tx.value),
          data: tx.data as `0x${string}`,
          gasLimit: BigInt(tx.gas),
        },
        { address: q.address, sponsor: false },
      )
    ).hash;
  };
  const exportWallet = async (f: Family, a: string) => {
    await assertOwner();
    if (linked[f] !== a) throw new Error("Wallet identity changed.");
    if (f === "solana") await exportSolana({ address: a });
    else await exportEvm({ address: a });
  };
  const usable = matches && thesisUser?.id === userId && status === "ready";
  const signBountyDevnet: NonNullable<
    import("./context").WalletState["signBountySubmission"]
  > = async (request) => {
    await assertOwner();
    if (request.address !== linked.solana || request.expires <= Date.now())
      throw new Error("Bounty transaction expired or wallet changed. Review it again.");
    const wallet = solana.wallets.find(
      (w) => w.standardWallet.name === "Privy" && w.address === request.address,
    );
    if (!wallet) throw new Error("Open your THESIS wallet before signing a bounty transaction.");
    let result;
    try {
      result = await signBountyTransaction({
        transaction: new Uint8Array(getBase64Encoder().encode(request.wire)),
        wallet,
        chain: "solana:devnet",
      });
    } catch {
      throw new Error(
        "Wallet signing did not complete. Review the bounty transaction and try again.",
      );
    }
    await assertOwner();
    return getBase64Decoder().decode(result.signedTransaction);
  };
  return (
    <WalletContext.Provider
      value={{
        status: usable ? "ready" : status === "ready" ? "connecting" : status,
        error,
        addresses: usable ? linked : {},
        retry: () => {
          blocked.current = false;
          setError("");
          setStatus("connecting");
          setAttempt((v) => v + 1);
        },
        send,
        sendThesisAnchor: async (input) => {
          await assertOwner();
          const q = anchorQuoteSchema.parse(input);
          if (q.address !== linked.solana || q.expires <= Date.now())
            throw new Error("Anchor preparation expired or wallet changed. Prepare again.");
          const wallet = solana.wallets.find(
            (w) => w.standardWallet.name === "Privy" && w.address === q.address,
          );
          if (!wallet) throw new Error("Solana wallet is not available.");
          const result = await signAndSendTransaction({
            transaction: anchorBytes(q),
            wallet,
            chain: q.cluster === "mainnet" ? "solana:mainnet" : "solana:devnet",
            options: {
              sponsor: false,
              optimisticBroadcast: false,
              skipSimulation: false,
              uiOptions: {
                showWalletUIs: true,
                isCancellable: true,
                description: `Anchor your original THESIS fingerprint on Solana ${q.cluster}. Estimated network fee: ${q.feeLamports / 1e9} ${q.cluster === "mainnet" ? "real SOL" : "devnet SOL"}.`,
                buttonText: "Approve thesis anchor",
              },
            },
          });
          return getBase58Decoder().decode(result.signature);
        },
        sendDevnetMemoCheck: async (input) => {
          await assertOwner();
          const q = memoCheckSchema.parse(input);
          if (q.address !== linked.solana || q.expires <= Date.now())
            throw new Error("Wallet check expired or wallet changed. Prepare again.");
          const wallet = solana.wallets.find(
            (w) => w.standardWallet.name === "Privy" && w.address === q.address,
          );
          if (!wallet) throw new Error("Solana wallet is not available.");
          const result = await signAndSendTransaction({
            transaction: memoCheckBytes(q),
            wallet,
            chain: "solana:devnet",
            options: { sponsor: false, optimisticBroadcast: false, skipSimulation: false },
          });
          return getBase58Decoder().decode(result.signature);
        },
        signBountyFunding: signBountyDevnet,
        signBountySubmission: signBountyDevnet,
        signBountyAward: signBountyDevnet,
        exportWallet,
        authorizeRenewal: async ({ address, signerId, policyId }) => {
          await assertOwner();
          if (linked.solana !== address) throw new Error("Wallet identity changed.");
          try {
            await addSigners({ address, signers: [{ signerId, policyIds: [policyId] }] });
          } catch {
            throw new Error(
              "Wallet authorization did not complete. Check renewal status before retrying.",
            );
          }
          await assertOwner();
        },
        manageSecurity: async () => {
          await assertOwner();
          showMfaEnrollmentModal();
        },
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}
