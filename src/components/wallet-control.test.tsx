import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { EmbeddedWalletContext, type EmbeddedWalletState } from "./embedded-wallet-context";
import { WalletControl } from "./wallet-control";
const state = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("@/lib/checkout.functions", () => ({ walletStatus: state.status }));
let wallet: EmbeddedWalletState;
beforeEach(() => {
  vi.clearAllMocks();
  wallet = {
    accountId: "owner",
    ready: false,
    address: null,
    activate: vi.fn(async () => {}),
    exportWallet: vi.fn(async () => {}),
    prove: vi.fn(async () => {
      throw new Error("test");
    }),
    retryAuth: vi.fn(async () => {}),
  };
  state.status.mockResolvedValue({ configured: false, wallet: null, recentProof: false });
});
afterEach(cleanup);
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EmbeddedWalletContext.Provider value={wallet}>
        <WalletControl userId="owner" />
      </EmbeddedWalletContext.Provider>
    </QueryClientProvider>,
  );
}
describe("wallet recovery UI", () => {
  it("retries wallet login without querying payment records before wallet creation", async () => {
    wallet.error = "Wallet authentication failed";
    show();
    expect(screen.getByRole("button", { name: "Create wallet" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry wallet login" }));
    await waitFor(() => expect(wallet.retryAuth).toHaveBeenCalledOnce());
    expect(state.status).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/Payment verification status is unavailable/),
    ).not.toBeInTheDocument();
  });
  it("lets an authenticated account create its wallet independently of payment setup", async () => {
    wallet.ready = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: "Create wallet" }));
    await waitFor(() => expect(wallet.activate).toHaveBeenCalledOnce());
    expect(state.status).not.toHaveBeenCalled();
  });
  it("keeps export available when payment status fails, and permits retrying only that query", async () => {
    wallet.ready = true;
    wallet.address = "11111111111111111111111111111111";
    state.status.mockRejectedValue(new Error("payment backend unavailable"));
    show();
    await screen.findByText(/Payment verification status is unavailable/);
    expect(screen.getByRole("button", { name: "Verify wallet" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Export wallet" }));
    await waitFor(() => expect(wallet.exportWallet).toHaveBeenCalledOnce());
    state.status.mockResolvedValue({ configured: false, wallet: null, recentProof: false });
    fireEvent.click(screen.getByRole("button", { name: "Retry payment status" }));
    await screen.findByText("Payment verification is not yet configured.");
    expect(state.status).toHaveBeenCalledTimes(2);
  });
});
