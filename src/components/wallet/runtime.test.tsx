import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WalletRuntime } from "./runtime";
import { useThesisWallet, type WalletState } from "./context";
const s = vi.hoisted(() => ({
  userId: "owner",
  privyUser: { linkedAccounts: [{ type: "custom_auth", customUserId: "owner" }] } as {
    linkedAccounts: Record<string, string>[];
  },
  createEvm: vi.fn(),
  createSol: vi.fn(),
  sync: vi.fn(),
  auth: vi.fn(),
  export: vi.fn(),
  add: vi.fn(),
  authOptions: {} as { enabled?: boolean; onError?: () => void },
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ ready: true, user: { id: s.userId } }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: s.auth, getUser: s.auth } },
}));
vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useMfaEnrollment: () => ({ showMfaEnrollmentModal: vi.fn() }),
  useSigners: () => ({ addSigners: s.add }),
  usePrivy: () => ({ ready: true, authenticated: true, user: s.privyUser }),
  useSubscribeToJwtAuthWithFlag: (o: typeof s.authOptions) => {
    s.authOptions = o;
  },
  useWallets: () => ({ ready: true, wallets: [] }),
  useCreateWallet: () => ({ createWallet: s.createEvm }),
  useExportWallet: () => ({ exportWallet: s.export }),
  useSendTransaction: () => ({ sendTransaction: vi.fn() }),
}));
vi.mock("@privy-io/react-auth/solana", () => ({
  useWallets: () => ({ ready: true, wallets: [] }),
  useCreateWallet: () => ({ createWallet: s.createSol }),
  useExportWallet: () => ({ exportWallet: s.export }),
  useSignTransaction: () => ({ signTransaction: vi.fn() }),
  useSignAndSendTransaction: () => ({ signAndSendTransaction: vi.fn() }),
}));
vi.mock("@/lib/wallet/functions", () => ({ syncWallets: s.sync }));
let latestWallet: WalletState;
function Status() {
  const w = useThesisWallet();
  latestWallet = w;
  return (
    <>
      <p>{w.status}</p>
      <p>{w.error}</p>
      <button onClick={() => s.authOptions.onError?.()}>Reject JWT</button>
      <button onClick={w.retry}>Retry</button>
    </>
  );
}
function show() {
  return render(
    <WalletRuntime appId="test-app" userId="owner">
      <Status />
    </WalletRuntime>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  s.userId = "owner";
  s.privyUser = { linkedAccounts: [{ type: "custom_auth", customUserId: "owner" }] };
  s.auth.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
  s.add.mockResolvedValue(undefined);
  s.createEvm.mockResolvedValue({});
  s.createSol.mockResolvedValue({});
  s.sync.mockResolvedValue({
    ok: true,
    value: [
      { family: "ethereum", address: "0x" + "a".repeat(40) },
      { family: "solana", address: "11111111111111111111111111111112" },
    ],
  });
});
it("creates both missing wallet families and links server-verified metadata", async () => {
  show();
  expect(await screen.findByText("ready")).toBeInTheDocument();
  expect(s.createEvm).toHaveBeenCalledTimes(1);
  expect(s.createSol).toHaveBeenCalledTimes(1);
  expect(s.sync).toHaveBeenCalledTimes(1);
});
it("reuses existing embedded wallets without creating additional accounts", async () => {
  s.privyUser.linkedAccounts.push(
    { type: "wallet", chainType: "ethereum", walletClientType: "privy" },
    { type: "wallet", chainType: "solana", walletClientType: "privy" },
  );
  show();
  await screen.findByText("ready");
  expect(s.createEvm).not.toHaveBeenCalled();
  expect(s.createSol).not.toHaveBeenCalled();
});
it("never creates wallets for a stale or mismatched Privy identity", async () => {
  s.privyUser = { linkedAccounts: [{ type: "custom_auth", customUserId: "someone-else" }] };
  show();
  expect(screen.getByText("connecting")).toBeInTheDocument();
  await waitFor(() => expect(s.authOptions.enabled).toBe(true));
  expect(s.createEvm).not.toHaveBeenCalled();
  expect(s.createSol).not.toHaveBeenCalled();
  expect(s.sync).not.toHaveBeenCalled();
});
it("pauses rejected JWT authentication until an explicit retry", async () => {
  show();
  await screen.findByText("ready");
  fireEvent.click(screen.getByText("Reject JWT"));
  expect(await screen.findByText("failed")).toBeInTheDocument();
  expect(s.authOptions.enabled).toBe(false);
  fireEvent.click(screen.getByText("Retry"));
  await waitFor(() => expect(s.authOptions.enabled).toBe(true));
});

it("attaches only the explicitly supplied restricted signer to the linked Solana wallet", async () => {
  show();
  await screen.findByText("ready");
  await latestWallet.authorizeRenewal!({
    address: "11111111111111111111111111111112",
    signerId: "subscription-signer",
    policyId: "restricted-policy",
  });
  expect(s.add).toHaveBeenCalledWith({
    address: "11111111111111111111111111111112",
    signers: [{ signerId: "subscription-signer", policyIds: ["restricted-policy"] }],
  });
});
it("never changes wallet permissions after ownership or wallet identity changes", async () => {
  show();
  await screen.findByText("ready");
  await expect(
    latestWallet.authorizeRenewal!({
      address: "wrong-wallet",
      signerId: "signer",
      policyId: "policy",
    }),
  ).rejects.toThrow("identity changed");
  s.auth.mockResolvedValue({ data: { user: { id: "someone-else" } }, error: null });
  await expect(
    latestWallet.authorizeRenewal!({
      address: "11111111111111111111111111111112",
      signerId: "signer",
      policyId: "policy",
    }),
  ).rejects.toThrow("Sign in again");
  expect(s.add).not.toHaveBeenCalled();
});

it("sanitizes provider attachment failures", async () => {
  show();
  await screen.findByText("ready");
  s.add.mockRejectedValue(new Error("upstream credential details"));
  await expect(
    latestWallet.authorizeRenewal!({
      address: "11111111111111111111111111111112",
      signerId: "signer",
      policyId: "policy",
    }),
  ).rejects.toThrow("Wallet authorization did not complete. Check renewal status before retrying.");
});
