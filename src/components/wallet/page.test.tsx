import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WalletPage } from "./page";
const mock = vi.hoisted(() => ({
  balances: vi.fn(),
  history: vi.fn(),
  quote: vi.fn(),
  request: vi.fn(),
  verify: vi.fn(),
  check: vi.fn(),
  send: vi.fn(),
  exportWallet: vi.fn(),
  copy: vi.fn(),
  qr: vi.fn(),
  retry: vi.fn(),
  status: "ready" as "ready" | "loading" | "connecting" | "creating" | "failed" | "unconfigured",
  ready: true,
  user: { id: "account-a" } as { id: string } | null,
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: mock.user, ready: mock.ready }),
}));
vi.mock("@/components/thesis-ui", () => ({
  SiteLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("./context", () => ({
  useThesisWallet: () => ({
    status: mock.status,
    error: "Could not load the wallet. Try again.",
    retry: mock.retry,
    addresses: { solana: "11111111111111111111111111111112", ethereum: "0x" + "a".repeat(40) },
    send: mock.send,
    exportWallet: mock.exportWallet,
  }),
}));
vi.mock("qrcode/lib/browser.js", () => ({ default: { toDataURL: mock.qr } }));
vi.mock("@/lib/wallet/functions", () => ({
  walletBalances: mock.balances,
  walletCashBalance: async () => ({
    ok: true,
    value: {
      networks: [{ network: "solana", usd: 250, unpriced: 0, warnings: [] }],
      retrievedAt: new Date().toISOString(),
    },
  }),
  walletHistory: mock.history,
  quoteTransfer: mock.quote,
  requestWalletReauth: mock.request,
  verifyWalletReauth: mock.verify,
  checkWalletReauth: mock.check,
  walletTransactionStatus: vi.fn(),
}));
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WalletPage />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mock.user = { id: "account-a" };
  mock.status = "ready";
  mock.ready = true;
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: mock.copy },
    configurable: true,
  });
  mock.copy.mockResolvedValue(undefined);
  mock.qr.mockResolvedValue("data:image/png;base64,cXJjb2Rl");
  mock.balances.mockImplementation(async ({ data }: { data: { network: string } }) => ({
    ok: true,
    value: {
      assets: [
        {
          id: "native",
          symbol: data.network === "solana" ? "SOL" : "ETH",
          decimals: data.network === "solana" ? 9 : 18,
          balance: data.network === "solana" ? "2500000000" : "1000000000000000000",
          supported: true,
        },
      ],
      warnings: [],
    },
  }));
  mock.history.mockResolvedValue({ ok: true, value: [] });
  mock.request.mockResolvedValue({ ok: true, value: { sent: true, requestedAt: Date.now() } });
  mock.verify.mockResolvedValue({
    ok: true,
    value: { userId: "account-a", expires: Date.now() + 120000 },
  });
});
it("shows real balances and changes the address family with the selected network", async () => {
  show();
  expect(await screen.findByText("2.5 SOL")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "base" } });
  expect(await screen.findByText("1 ETH")).toBeInTheDocument();
  expect(screen.getByText("0x" + "a".repeat(40))).toBeInTheDocument();
  expect(mock.balances).toHaveBeenCalledWith({ data: { network: "base", tokens: [] } });
});
it("copies and encodes only the exact selected address", async () => {
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
  await waitFor(() => expect(mock.copy).toHaveBeenCalledWith("11111111111111111111111111111112"));
  fireEvent.click(screen.getByRole("button", { name: "Receive" }));
  expect(await screen.findByAltText("Solana receiving address QR code")).toBeInTheDocument();
  expect(mock.qr).toHaveBeenCalledWith("11111111111111111111111111111112", expect.any(Object));
});
it("exports only after the dedicated warning acknowledgement, without reauthentication", async () => {
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Export Private Key" }));
  expect(screen.getByRole("button", { name: "Reveal Private Key" })).toBeDisabled();
  expect(screen.getByText(/THESIS cannot recover your wallet/)).toBeInTheDocument();
  expect(mock.exportWallet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Reveal Private Key" }));
  await waitFor(() =>
    expect(mock.exportWallet).toHaveBeenCalledWith("solana", "11111111111111111111111111111112"),
  );
  expect(mock.request).not.toHaveBeenCalled();
  expect(mock.verify).not.toHaveBeenCalled();
  expect(mock.check).not.toHaveBeenCalled();
  expect(await screen.findByText(/Secure export window closed/)).toBeInTheDocument();
});
it("cancellation and reopening reset acknowledgement", async () => {
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Export Private Key" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Export Private Key" }));
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Reveal Private Key" })).toBeDisabled();
  expect(mock.exportWallet).not.toHaveBeenCalled();
});
it("does not replace a failed balance request with a fake zero", async () => {
  mock.balances.mockResolvedValue({
    ok: false,
    error: "Network provider is temporarily unavailable.",
  });
  show();
  expect(await screen.findByText("Unavailable")).toBeInTheDocument();
  expect(screen.queryByText("0 SOL")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
});
it.each(["loading", "connecting", "creating", "failed", "unconfigured"] as const)(
  "keeps balances and transfers unavailable while wallet is %s",
  (status) => {
    mock.status = status;
    show();
    expect(mock.balances).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  },
);
it("retries a failed connection only after an explicit click", () => {
  mock.status = "failed";
  show();
  expect(mock.retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry wallet connection" }));
  expect(mock.retry).toHaveBeenCalledTimes(1);
});
it("recovers balances through the retry action", async () => {
  mock.balances.mockResolvedValueOnce({ ok: false, error: "Network unavailable." });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Retry balances" }));
  expect(await screen.findByText("2.5 SOL")).toBeInTheDocument();
  expect(mock.balances).toHaveBeenCalledTimes(2);
});
it("recovers transaction history independently", async () => {
  mock.history.mockResolvedValueOnce({ ok: false, error: "History unavailable." });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Retry transactions" }));
  await waitFor(() => expect(mock.history).toHaveBeenCalledTimes(2));
  expect(mock.retry).not.toHaveBeenCalled();
});
it("reviews fees and signs once after explicit confirmation without email verification", async () => {
  const quote = {
    network: "solana",
    asset: "native",
    recipient: "11111111111111111111111111111113",
    amount: "0.1",
    address: "11111111111111111111111111111112",
    decimals: 9,
    symbol: "SOL",
    atomic: "100000000",
    fee: "5000",
    rent: "0",
    expires: Date.now() + 60000,
    transaction: [0],
  };
  mock.quote.mockResolvedValue({ ok: true, value: quote });
  let resolveSend!: (hash: string) => void;
  mock.send.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        resolveSend = resolve;
      }),
  );
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByLabelText("Recipient wallet address"), {
    target: { value: quote.recipient },
  });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "0.1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transfer" }));
  expect(await screen.findByText("0.000005 SOL")).toBeInTheDocument();
  expect(mock.send).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Confirm and sign transfer" })).toBeDisabled();
  expect(screen.queryByText(/Verify your THESIS email/)).not.toBeInTheDocument();
  expect(mock.request).not.toHaveBeenCalled();
  expect(mock.verify).not.toHaveBeenCalled();
  expect(mock.check).not.toHaveBeenCalled();
  expect(mock.quote).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Confirm and sign transfer" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and sign transfer" }));
  await waitFor(() => expect(mock.send).toHaveBeenCalledTimes(1));
  expect(mock.send).toHaveBeenCalledWith(quote);
  expect(screen.getByRole("button", { name: "Awaiting your signature…" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Awaiting your signature…" }));
  expect(mock.send).toHaveBeenCalledTimes(1);
  resolveSend("2".repeat(88));
  expect(
    await screen.findByText("Transaction submitted. Waiting for confirmation."),
  ).toBeInTheDocument();
  expect(localStorage.getItem("thesis:wallet-transactions:account-a")).not.toContain("123456");
});
it("rejects an expired fee estimate before calling Privy", async () => {
  const quote = {
    network: "solana",
    asset: "native",
    recipient: "11111111111111111111111111111113",
    amount: "0.1",
    address: "11111111111111111111111111111112",
    decimals: 9,
    symbol: "SOL",
    atomic: "100000000",
    fee: "5000",
    rent: "0",
    expires: Date.now() - 1,
    transaction: [0],
  };
  mock.quote.mockResolvedValue({ ok: true, value: quote });
  mock.send.mockResolvedValue("2".repeat(88));
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.change(screen.getByLabelText("Recipient wallet address"), {
    target: { value: quote.recipient },
  });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "0.1" } });
  fireEvent.click(screen.getByRole("button", { name: "Review transfer" }));
  expect(await screen.findByText("0.000005 SOL")).toBeInTheDocument();
  expect(mock.send).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Confirm and sign transfer" })).toBeDisabled();
  expect(screen.queryByText(/Verify your THESIS email/)).not.toBeInTheDocument();
  expect(mock.request).not.toHaveBeenCalled();
  expect(mock.verify).not.toHaveBeenCalled();
  expect(mock.check).not.toHaveBeenCalled();
  expect(mock.quote).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Confirm and sign transfer" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and sign transfer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Fee estimate expired");
  expect(mock.send).not.toHaveBeenCalled();
});
it("exports the selected EVM address and safely handles cancellation", async () => {
  mock.exportWallet.mockRejectedValue(new Error("provider detail must not be shown"));
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "base" } });
  await screen.findByText("1 ETH");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Export Private Key" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Reveal Private Key" }));
  await screen.findByText(/Wallet export was cancelled/);
  expect(mock.exportWallet).toHaveBeenCalledWith("ethereum", "0x" + "a".repeat(40));
  expect(screen.queryByText("provider detail must not be shown")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to wallet settings" }));
  expect(screen.queryByText(/Secure export window closed/)).not.toBeInTheDocument();
});

it("places the real USD portfolio summary before network balances", async () => {
  show();
  const heading = await screen.findByText("Cash Balance");
  expect(await screen.findAllByText("$250.00")).toHaveLength(2);
  expect(
    heading.compareDocumentPosition(screen.getByText("Native balance")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
