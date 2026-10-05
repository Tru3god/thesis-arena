import {
  useCallback,
  useRef,
  useState,
  useEffect,
  type Dispatch,
  type SetStateAction,
} from "react";
import { PrivyProvider, usePrivy, useSyncJwtBasedAuthState, type User } from "@privy-io/react-auth";
import {
  defaultSolanaRpcsPlugin,
  useCreateWallet,
  useExportWallet,
  useSignMessage,
  useSignTransaction,
  useWallets,
} from "@privy-io/react-auth/solana";
import { PublicKey } from "@solana/web3.js";
import { supabase } from "@/integrations/supabase/client";
import {
  externalWalletJwt,
  checkedWalletTransaction,
  walletAuthFailure,
  walletChain,
} from "@/lib/embedded-wallet";
import { proveConnectedWallet, type SolanaWallet } from "@/lib/solana-wallet";
import { walletStatus } from "@/lib/checkout.functions";
import type { EmbeddedWalletState } from "./embedded-wallet-context";

const solanaRpcPlugins = [defaultSolanaRpcsPlugin()];

function WalletRuntime({
  userId,
  publish,
}: {
  userId: string | null;
  publish: Dispatch<SetStateAction<EmbeddedWalletState>>;
}) {
  const privy = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { exportWallet } = useExportWallet();
  const { signMessage } = useSignMessage();
  const { signTransaction } = useSignTransaction();
  const [error, setError] = useState("");
  const [blockedAccount, setBlockedAccount] = useState<string | null>(null);
  const retrying = useRef(false);
  const attemptAccount = useRef<string | null>(null);
  const current = useRef({ userId, privy, wallets });
  current.current = { userId, privy, wallets };
  const legacyRefreshFor = useRef<string | null>(null);
  const getExternalJwt = useCallback(async () => {
    if (!userId) return undefined;
    attemptAccount.current = userId;
    try {
      const refreshLegacy = legacyRefreshFor.current !== userId;
      legacyRefreshFor.current = userId;
      return await externalWalletJwt(userId, { refreshLegacy });
    } catch (e) {
      if (current.current.userId === userId) {
        setBlockedAccount(userId);
        setError(walletAuthFailure(e));
      }
      return undefined;
    }
  }, [userId]);
  const notifyAuth = useRef<(() => void) | null>(null);
  const subscribe = useCallback(
    (notify: () => void) => {
      notifyAuth.current = notify;
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || session?.user.id === userId) notify();
      });
      return () => {
        notifyAuth.current = null;
        data.subscription.unsubscribe();
      };
    },
    [userId],
  );
  const onAuthenticated = useCallback(({ user }: { user: User }) => {
    setError("");
    // Replay an account switch that occurred while Privy's JWT exchange was busy.
    if (
      !user.linkedAccounts.some(
        (a) => a.type === "custom_auth" && a.customUserId === current.current.userId,
      )
    )
      setTimeout(() => notifyAuth.current?.(), 0);
  }, []);
  const onError = useCallback((e: Error) => {
    const owner = attemptAccount.current;
    if (owner && current.current.userId === owner) {
      setBlockedAccount(owner);
      setError(walletAuthFailure(e));
    }
  }, []);
  // Privy changes its session state during error recovery. Keep those changes,
  // Supabase refresh events and rerenders from repeatedly exchanging a rejected JWT.
  useSyncJwtBasedAuthState({
    enabled: !userId || blockedAccount !== userId,
    getExternalJwt,
    subscribe,
    onAuthenticated,
    onError,
  });
  useEffect(() => setError(""), [userId]);
  const matched = privy.user?.linkedAccounts.some(
    (a) => a.type === "custom_auth" && a.customUserId === userId,
  );
  const linked = matched
    ? privy.user?.linkedAccounts.find(
        (a) => a.type === "wallet" && a.chainType === "solana" && a.walletClientType === "privy",
      )
    : undefined;
  const address = linked?.type === "wallet" ? linked.address : null;
  const ready = !!userId && privy.ready && privy.authenticated && !!matched && walletsReady;
  async function guard(requireWallet = true) {
    if (!userId) throw new Error("Sign in before using your wallet.");
    await externalWalletJwt(userId);
    const state = current.current;
    if (
      state.userId !== userId ||
      !state.privy.authenticated ||
      !state.privy.user?.linkedAccounts.some(
        (a) => a.type === "custom_auth" && a.customUserId === userId,
      )
    )
      throw new Error("Wallet account does not match your THESIS account. Sign in again.");
    const account = state.privy.user.linkedAccounts.find(
      (a) => a.type === "wallet" && a.chainType === "solana" && a.walletClientType === "privy",
    );
    const wallet =
      account?.type === "wallet"
        ? state.wallets.find((w) => w.address === account.address)
        : undefined;
    if (requireWallet && (!wallet || wallet.address !== address))
      throw new Error("Embedded wallet is not ready or has changed. Try again.");
    return wallet;
  }
  const adapter: SolanaWallet = {
    get publicKey() {
      return current.current.userId === userId && address ? new PublicKey(address) : null;
    },
    async connect() {
      const wallet = (await guard())!;
      return { publicKey: new PublicKey(wallet.address) };
    },
    async signMessage(message) {
      const wallet = (await guard())!;
      const result = await signMessage({ message, wallet });
      await guard();
      return result;
    },
    async signTransaction(transaction) {
      const wallet = (await guard())!;
      const status = await walletStatus();
      if (!status.configured) throw new Error("Payment verification is not yet configured.");
      const chain = walletChain(status.genesisHash);
      await guard();
      const result = await signTransaction({
        wallet,
        chain,
        transaction: transaction.serialize({
          requireAllSignatures: false,
          verifySignatures: false,
        }),
      });
      await guard();
      return checkedWalletTransaction(transaction, result.signedTransaction);
    },
  };
  useEffect(() => {
    publish({
      accountId: userId,
      ready,
      address,
      error:
        error ||
        (privy.error
          ? "Wallet service could not initialize. Check the Privy app ID and allowed origin, then reload."
          : "") ||
        (privy.ready && privy.authenticated && userId && !matched
          ? "Wallet account does not match your THESIS account. Sign in again."
          : ""),
      retryAuth: async () => {
        if (!userId || current.current.userId !== userId)
          throw new Error("Sign in again before using your wallet.");
        if (retrying.current) return;
        retrying.current = true;
        try {
          await externalWalletJwt(userId, { refresh: true });
          if (current.current.userId !== userId)
            throw new Error("Your account changed. Sign in again.");
          setError("");
          setBlockedAccount(null);
          // Re-enabling the hook starts an exchange and restores its subscription.
          // When it was already enabled, use the existing subscription instead.
          notifyAuth.current?.();
        } catch (e) {
          if (current.current.userId === userId) {
            setBlockedAccount(userId);
            setError(walletAuthFailure(e));
          }
          throw e;
        } finally {
          retrying.current = false;
        }
      },
      activate: async () => {
        await guard(false);
        if (!address) await createWallet();
        await externalWalletJwt(userId!);
      },
      exportWallet: async () => {
        await guard();
        await exportWallet({ address: address! });
      },
      prove: async () => {
        await guard();
        return proveConnectedWallet(adapter);
      },
    });
    // Published actions recheck current identity and wallet through the live ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ready,
    address,
    error,
    userId,
    publish,
    matched,
    privy.ready,
    privy.authenticated,
    privy.error,
  ]);
  return null;
}
export default function PrivyWalletRuntime({
  userId,
  publish,
}: {
  userId: string | null;
  publish: Dispatch<SetStateAction<EmbeddedWalletState>>;
}) {
  return (
    <PrivyProvider
      appId={import.meta.env["VITE_PRIVY_APP_ID"] || "cmuvl66pw000f0cjybbwni2zb"}
      config={{
        plugins: solanaRpcPlugins,
        embeddedWallets: {
          ethereum: { createOnLogin: "off" },
          solana: { createOnLogin: "off" },
          showWalletUIs: true,
        },
        appearance: { walletChainType: "solana-only" },
      }}
    >
      <WalletRuntime userId={userId} publish={publish} />
    </PrivyProvider>
  );
}
