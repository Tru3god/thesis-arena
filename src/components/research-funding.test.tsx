import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ResearchRequestDraft } from "@/lib/research-hub-db";
const m = vi.hoisted(() => ({
  read: vi.fn(),
  prepare: vi.fn(),
  send: vi.fn(),
  refresh: vi.fn(),
  sign: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/lib/research-funding.functions", () => ({
  readBountyFunding: m.read,
  prepareBountyDeposit: m.prepare,
  sendBountyDeposit: m.send,
  refreshBountyDeposit: m.refresh,
}));
vi.mock("./wallet/context", () => ({
  useThesisWallet: () => ({ status: "ready", signBountyFunding: m.sign }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
import { BountyFundingControls } from "./research-funding";
const draft = {
  id: "request",
  user_id: "host",
  revision: 1,
  title: "Research",
  kind: "bounty",
} as ResearchRequestDraft;
const funding = {
  request_id: "request",
  user_id: "host",
  manifest: "{}",
  funded_at: null,
  funding_signature: null,
  host_address: "wallet",
  gross_slots: [4000000, 4000000, 2000000],
  deadline: "2026-10-17T16:00:00Z",
  review_until: "2026-10-31T16:00:00Z",
  settle_after: "2026-11-07T16:00:00Z",
};
const transaction = {
  request_id: "request",
  user_id: "host",
  signed_wire: null,
  signature: null,
  blockhash: "block",
  id: "attempt",
  status: "prepared",
  unsigned_wire: "UNSIGNED",
  fee_lamports: 5000,
  rent_lamports: 20000,
  expires_at: new Date(Date.now() + 60000).toISOString(),
};
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <BountyFundingControls draft={draft} edit={m.edit} remove={m.remove} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  m.read.mockResolvedValue({ enabled: true, funding: null, transaction: null });
  m.sign.mockResolvedValue("SIGNED");
  m.prepare.mockResolvedValue({});
  m.send.mockResolvedValue({});
});
it("does not sign or prepare until the host explicitly reviews funding", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Review devnet funding" }));
  await waitFor(() => expect(m.prepare).toHaveBeenCalledOnce());
  expect(m.prepare.mock.calls[0]![0].data).toMatchObject({ requestId: "request", revision: 1 });
  expect(m.sign).not.toHaveBeenCalled();
});
it("requires acknowledgement and shows actual budget, split and rent before signing", async () => {
  m.read.mockResolvedValue({ enabled: true, funding, transaction });
  show();
  const button = await screen.findByRole("button", { name: "Sign and fund test bounty" });
  expect(button).toBeDisabled();
  expect(screen.getByText("Budget: 10 test USDC")).toBeInTheDocument();
  expect(screen.getByText(/Slot 1: 4 gross · 3.92 to researcher/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button);
  await waitFor(() =>
    expect(m.send).toHaveBeenCalledWith({ data: { id: "attempt", signedWire: "SIGNED" } }),
  );
  expect(m.sign).toHaveBeenCalledWith(
    expect.objectContaining({ address: "wallet", wire: "UNSIGNED" }),
  );
});
it("keeps funding unavailable with gates off", async () => {
  m.read.mockResolvedValue({ enabled: false, funding: null, transaction: null });
  show();
  await screen.findByText("Devnet funding is not enabled yet.");
  expect(screen.queryByRole("button", { name: "Review devnet funding" })).not.toBeInTheDocument();
});
it("provides recovery using the same saved transaction and never signs again", async () => {
  m.read.mockResolvedValue({
    enabled: true,
    funding,
    transaction: { ...transaction, status: "submitted", signature: "signature" },
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Retry same funding transaction" }));
  await waitFor(() => expect(m.send).toHaveBeenCalledWith({ data: { id: "attempt" } }));
  expect(m.sign).not.toHaveBeenCalled();
});
it("shows expired funded requests without claiming they remain available for submissions", async () => {
  m.read.mockResolvedValue({
    enabled: false,
    funding: {
      ...funding,
      deadline: new Date(Date.now() - 1000).toISOString(),
      funded_at: "2026-10-16T16:00:00Z",
      funding_signature: "signature",
    },
    transaction: { ...transaction, status: "confirmed" },
  });
  show();
  await screen.findByText("Expired · Submissions closed");
  expect(screen.getByText("Funded on devnet")).toBeInTheDocument();
  expect(screen.queryByText("Available in Browse")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /fund test bounty/ })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View devnet funding transaction" })).toHaveAttribute(
    "href",
    "https://explorer.solana.com/tx/signature?cluster=devnet",
  );
});
it("keeps a verified funded request available before its submission deadline", async () => {
  m.read.mockResolvedValue({
    enabled: false,
    funding: {
      ...funding,
      deadline: new Date(Date.now() + 60000).toISOString(),
      funded_at: new Date().toISOString(),
      funding_signature: "signature",
    },
    transaction: { ...transaction, status: "confirmed" },
  });
  show();
  await screen.findByText("Available in Browse");
  expect(screen.queryByText("Expired · Submissions closed")).not.toBeInTheDocument();
  expect(screen.getByText("Funded on devnet")).toBeInTheDocument();
});
it("fails closed on database errors and retains status recovery", async () => {
  m.read.mockRejectedValue(Error("Database rollout required"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("Database rollout required");
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
});

it("handles an empty transport response without leaking query keys or unlocking a draft", async () => {
  m.read.mockResolvedValue(undefined);
  show();
  expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(
    "Funding status did not load completely",
  );
  expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  expect(screen.queryByText(/data is undefined/)).not.toBeInTheDocument();
  expect(m.sign).not.toHaveBeenCalled();
});
it("lets paused attempts reload settings without signing or broadcasting", async () => {
  m.read.mockResolvedValue({ enabled: false, funding, transaction });
  show();
  const check = await screen.findByRole("button", { name: "Check funding status" });
  expect(check).toBeEnabled();
  expect(screen.getByRole("button", { name: "Sign and fund test bounty" })).toBeDisabled();
  fireEvent.click(check);
  await screen.findByText(
    "Devnet funding is paused. Refresh its status after the funding setting is enabled.",
  );
  expect(m.refresh).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  m.read.mockResolvedValue({ enabled: true, funding, transaction });
  fireEvent.click(screen.getByRole("button", { name: "Check funding status" }));
  await waitFor(() => expect(m.refresh).toHaveBeenCalledWith({ data: { id: "attempt" } }));
  expect(m.sign).not.toHaveBeenCalled();
});
it("blocks signing an expired prepared transaction while keeping status recovery available", async () => {
  m.read.mockResolvedValue({
    enabled: true,
    funding,
    transaction: { ...transaction, expires_at: new Date(Date.now() - 1000).toISOString() },
  });
  show();
  await screen.findByText(
    "Prepared transaction expired. Check funding status before preparing it again.",
  );
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("button", { name: "Sign and fund test bounty" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Check funding status" })).toBeEnabled();
});
