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
  user: { id: "account-a" } as { id: string } | null,
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: mock.user, ready: true }) }));
vi.mock("@/components/thesis-ui", () => ({
  SiteLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("./context", () => ({
  useThesisWallet: () => ({
    status: "ready",
    addresses: { solana: "11111111111111111111111111111112", ethereum: "0x" + "a".repeat(40) },
    send: mock.send,
    exportWallet: mock.exportWallet,
  }),
}));
vi.mock("qrcode/lib/browser.js", () => ({ default: { toDataURL: mock.qr } }));
vi.mock("@/lib/wallet/functions", () => ({
  walletBalances: mock.balances,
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
it("never opens export before risk confirmation and fresh verification", async () => {
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("button", { name: "Export wallet" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Send verification email" }));
  fireEvent.change(await screen.findByLabelText("Email verification code (if included)"), {
    target: { value: "123456" },
  });
  expect(mock.exportWallet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Export wallet" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Export wallet" }));
  await waitFor(() =>
    expect(mock.exportWallet).toHaveBeenCalledWith("solana", "11111111111111111111111111111112"),
  );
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
it("does not allow a different THESIS user's verification to unlock export", async () => {
  mock.verify.mockResolvedValue({
    ok: true,
    value: { userId: "account-b", expires: Date.now() + 120000 },
  });
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Send verification email" }));
  fireEvent.change(await screen.findByLabelText("Email verification code (if included)"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
  expect(await screen.findByText("Account changed. Sign in again.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Export wallet" })).toBeDisabled();
  expect(mock.exportWallet).not.toHaveBeenCalled();
});
it("reviews fees, reauthenticates and signs once only after explicit confirmation", async () => {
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
  fireEvent.click(screen.getByRole("button", { name: "Send verification email" }));
  fireEvent.change(await screen.findByLabelText("Email verification code (if included)"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify identity" }));
  await waitFor(() => expect(mock.quote).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Confirm and sign transfer" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm and sign transfer" }));
  await waitFor(() => expect(mock.send).toHaveBeenCalledTimes(1));
  expect(mock.send).toHaveBeenCalledWith(quote);
  expect(
    await screen.findByText("Transaction submitted. Waiting for confirmation."),
  ).toBeInTheDocument();
  expect(localStorage.getItem("thesis:wallet-transactions:account-a")).not.toContain("123456");
});
it("keeps export locked until the server confirms the email link", async () => {
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Send verification email" }));
  await screen.findByRole("button", { name: "Check verification" });
  mock.check.mockResolvedValueOnce({
    ok: false,
    error: "Email verification is missing or expired.",
  });
  fireEvent.click(screen.getByRole("button", { name: "Check verification" }));
  await screen.findByText("Email verification is missing or expired.");
  expect(screen.getByRole("button", { name: "Export wallet" })).toBeDisabled();
  mock.check.mockResolvedValueOnce({
    ok: true,
    value: { userId: "account-a", expires: Date.now() + 120000 },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check verification" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Export wallet" })).toBeEnabled());
  expect(mock.exportWallet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Export wallet" }));
  await waitFor(() => expect(mock.exportWallet).toHaveBeenCalledTimes(1));
});
it("restores only the pending request after returning in a new tab", async () => {
  localStorage.setItem("thesis-wallet-reauth:account-a", JSON.stringify(Date.now() - 30000));
  show();
  await screen.findByText("2.5 SOL");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("checkbox"));
  await screen.findByRole("button", { name: "Check verification" });
  expect(mock.request).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Export wallet" })).toBeDisabled();
  mock.check.mockResolvedValueOnce({
    ok: true,
    value: { userId: "account-b", expires: Date.now() + 120000 },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check verification" }));
  await screen.findByText("Account changed. Sign in again.");
  expect(mock.exportWallet).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Export wallet" })).toBeDisabled();
});
