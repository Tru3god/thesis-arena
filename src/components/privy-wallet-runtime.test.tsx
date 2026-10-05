import { useState } from "react";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, beforeEach, afterEach, vi, expect } from "vitest";
import type { EmbeddedWalletState } from "./embedded-wallet-context";
const state = vi.hoisted(() => ({
  subject: "owner",
  walletAddress: "11111111111111111111111111111111",
  externalAddress: "external",
  authenticated: true,
  jwt: vi.fn(),
  create: vi.fn(),
  export: vi.fn(),
  prove: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: React.ReactNode }) => children,
  usePrivy: () => ({
    ready: true,
    authenticated: state.authenticated,
    user: {
      linkedAccounts: [
        { type: "custom_auth", customUserId: state.subject },
        {
          type: "wallet",
          chainType: "solana",
          walletClientType: "other",
          address: state.externalAddress,
        },
        ...(state.walletAddress
          ? [
              {
                type: "wallet",
                chainType: "solana",
                walletClientType: "privy",
                address: state.walletAddress,
              },
            ]
          : []),
      ],
    },
  }),
  useSyncJwtBasedAuthState: (input: unknown) => state.sync(input),
}));
vi.mock("@privy-io/react-auth/solana", () => ({
  defaultSolanaRpcsPlugin: () => ({ id: "test-default-rpcs" }),
  useWallets: () => ({
    ready: true,
    wallets: [{ address: state.externalAddress }, { address: state.walletAddress }],
  }),
  useCreateWallet: () => ({ createWallet: state.create }),
  useExportWallet: () => ({ exportWallet: state.export }),
  useSignMessage: () => ({ signMessage: vi.fn() }),
  useSignTransaction: () => ({ signTransaction: vi.fn() }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  },
}));
vi.mock("@/lib/embedded-wallet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/embedded-wallet")>()),
  externalWalletJwt: (id: string, options?: unknown) => state.jwt(id, options),
  checkedWalletTransaction: vi.fn(),
}));
vi.mock("@/lib/solana-wallet", () => ({ proveConnectedWallet: state.prove }));
vi.mock("@/lib/checkout.functions", () => ({ walletStatus: vi.fn() }));
import Runtime from "./privy-wallet-runtime";
function Harness({ userId = "owner" }: { userId?: string | null }) {
  const [wallet, setWallet] = useState<EmbeddedWalletState>({
    ready: false,
    address: null,
    activate: async () => {},
    exportWallet: async () => {},
    prove: async () => {
      throw new Error("Not loaded");
    },
  });
  const [error, setError] = useState("");
  return (
    <>
      <Runtime userId={userId} publish={setWallet} />
      <p>{wallet?.ready ? "ready" : "waiting"}</p>
      <p>{wallet?.address || "no wallet"}</p>
      <p role="alert">{error || wallet.error}</p>
      <button onClick={() => wallet?.exportWallet().catch((e) => setError(e.message))}>
        Export
      </button>
      <button onClick={() => wallet?.retryAuth?.().catch((e) => setError(e.message))}>Retry</button>
      <button onClick={() => wallet?.activate().catch((e) => setError(e.message))}>Create</button>
    </>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  state.subject = "owner";
  state.authenticated = true;
  state.walletAddress = "11111111111111111111111111111111";
  state.jwt.mockResolvedValue("jwt");
});
afterEach(cleanup);
describe("embedded wallet account isolation", () => {
  it("exports the owner's embedded wallet even when an external wallet is first", async () => {
    render(<Harness />);
    await screen.findByText("ready");
    fireEvent.click(screen.getByText("Export"));
    await waitFor(() =>
      expect(state.export).toHaveBeenCalledWith({ address: state.walletAddress }),
    );
  });
  it("rejects a Privy subject belonging to another THESIS account", async () => {
    state.subject = "someone-else";
    render(<Harness />);
    fireEvent.click(screen.getByText("Export"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("does not match"));
    expect(state.export).not.toHaveBeenCalled();
    expect(screen.getByText("no wallet")).toBeInTheDocument();
  });
  it("rechecks Supabase before export and blocks a revoked session", async () => {
    state.jwt.mockRejectedValue(new Error("Sign in again"));
    render(<Harness />);
    fireEvent.click(screen.getByText("Export"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Sign in again"));
    expect(state.export).not.toHaveBeenCalled();
  });
  it("creates only when the authenticated account has no embedded wallet", async () => {
    state.walletAddress = "";
    render(<Harness />);
    fireEvent.click(screen.getByText("Create"));
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    expect(state.jwt).toHaveBeenCalledWith("owner", undefined);
  });
  it("denies a pending action after switching accounts", async () => {
    let resolve!: (token: string) => void;
    state.jwt.mockReturnValue(
      new Promise<string>((r) => {
        resolve = r;
      }),
    );
    const view = render(<Harness />);
    fireEvent.click(screen.getByText("Export"));
    view.rerender(<Harness userId="next-owner" />);
    resolve("old-token");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("does not match"));
    expect(state.export).not.toHaveBeenCalled();
  });
  it("hides and denies wallets after logout", async () => {
    render(<Harness userId={null} />);
    fireEvent.click(screen.getByText("Export"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Sign in before"));
    expect(state.export).not.toHaveBeenCalled();
    expect(screen.getByText("no wallet")).toBeInTheDocument();
  });
});

describe("wallet login recovery", () => {
  it("refreshes the verified session and notifies Privy on retry", async () => {
    render(<Harness />);
    const sync = state.sync.mock.calls.at(-1)![0] as {
      subscribe: (notify: () => void) => () => void;
      getExternalJwt: () => Promise<string | undefined>;
      onError: (e: Error) => void;
    };
    await act(async () => {
      await sync.getExternalJwt();
    });
    const notify = vi.fn();
    const unsubscribe = sync.subscribe(notify);
    act(() =>
      sync.onError(
        Object.assign(new Error("private provider details"), {
          privyErrorCode: "invalid_custom_jwt",
        }),
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("invalid_custom_jwt");
    expect(screen.getByRole("alert")).not.toHaveTextContent("private provider details");
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(false);
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(state.jwt).toHaveBeenCalledWith("owner", { refresh: true }));
    await waitFor(() => expect(notify).toHaveBeenCalledOnce());
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(true);
    unsubscribe();
  });
  it("limits automatic legacy-token refresh to one attempt per account", async () => {
    render(<Harness />);
    const sync = state.sync.mock.calls.at(-1)![0] as {
      getExternalJwt: () => Promise<string | undefined>;
    };
    await act(async () => {
      await sync.getExternalJwt();
      await sync.getExternalJwt();
    });
    expect(state.jwt.mock.calls.slice(-2)).toEqual([
      ["owner", { refreshLegacy: true }],
      ["owner", { refreshLegacy: false }],
    ]);
  });
  it("keeps rejected JWT synchronization disabled across SDK state changes", async () => {
    const view = render(<Harness />);
    const sync = state.sync.mock.calls.at(-1)![0];
    await act(async () => {
      await sync.getExternalJwt();
    });
    act(() =>
      sync.onError(
        Object.assign(new Error("rejected"), {
          privyErrorCode: "missing_or_invalid_token",
        }),
      ),
    );
    state.authenticated = false;
    view.rerender(<Harness />);
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(false);
    state.authenticated = true;
    view.rerender(<Harness />);
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(false);
    expect(screen.getByRole("alert")).toHaveTextContent("missing_or_invalid_token");
    // SDK disables and unsubscribes; manual recovery must not require that old listener.
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(true));
    expect(state.jwt).toHaveBeenCalledWith("owner", { refresh: true });
  });
  it("stays paused when explicit session refresh fails", async () => {
    render(<Harness />);
    const sync = state.sync.mock.calls.at(-1)![0];
    await act(async () => {
      await sync.getExternalJwt();
    });
    act(() => sync.onError(new Error("rejected")));
    state.jwt.mockRejectedValue(new Error("Sign in again"));
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Sign in again"));
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(false);
  });
  it("does not let an old account's failure pause the new account or logout", async () => {
    const view = render(<Harness />);
    const sync = state.sync.mock.calls.at(-1)![0];
    await act(async () => {
      await sync.getExternalJwt();
    });
    view.rerender(<Harness userId="next-owner" />);
    act(() => sync.onError(new Error("old account rejected")));
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(true);
    view.rerender(<Harness userId={null} />);
    expect(state.sync.mock.calls.at(-1)![0].enabled).toBe(true);
  });
});
