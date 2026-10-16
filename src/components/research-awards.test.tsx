import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const m = vi.hoisted(() => ({
  read: vi.fn(),
  prepare: vi.fn(),
  send: vi.fn(),
  refresh: vi.fn(),
  sign: vi.fn(),
}));
vi.mock("@/lib/research-awards.functions", () => ({
  readHostBountyReview: m.read,
  prepareBountyAward: m.prepare,
  sendBountyAward: m.send,
  refreshBountyAward: m.refresh,
}));
vi.mock("./wallet/context", () => ({
  useThesisWallet: () => ({ status: "ready", signBountyAward: m.sign }),
}));
import { HostBountyReview } from "./research-awards";
const data = {
  funding: { host_address: "host", review_until: new Date(Date.now() + 3600000).toISOString() },
  enabled: true,
  fresh: true,
  canPropose: true,
  history: [],
  hasMore: false,
  state: { slots: [{ gross: "5000000", state: 0 }] },
  submissions: [
    {
      id: "submission",
      title: "Report",
      researcher_address: "researcher-wallet",
      content: "Private research body",
      created_at: new Date().toISOString(),
    },
  ],
};
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <HostBountyReview requestId="request" userId="host" />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  m.read.mockResolvedValue(data);
  m.prepare.mockResolvedValue({});
  m.sign.mockResolvedValue("SIGNED");
  m.send.mockResolvedValue({});
});
it("lets the host inspect confirmed research and prepare the exact slot selection", async () => {
  show();
  await screen.findByLabelText("Research version");
  fireEvent.change(screen.getByLabelText("Research version"), { target: { value: "submission" } });
  expect(screen.getByText("Private research body")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review award proposal" }));
  await waitFor(() => expect(m.prepare).toHaveBeenCalledOnce());
  expect(m.prepare.mock.calls[0]![0].data).toMatchObject({
    requestId: "request",
    submissionId: "submission",
    slot: 0,
  });
  expect(m.sign).not.toHaveBeenCalled();
});
it("keeps signing disabled until acknowledgement", async () => {
  m.read.mockResolvedValue({
    ...data,
    history: [
      {
        id: "proposal",
        slot_index: 0,
        status: "prepared",
        unsigned_wire: "WIRE",
        expires_at: new Date(Date.now() + 60000).toISOString(),
        gross_atomic: 5000000,
        fee_lamports: 5000,
        researcher_address: "researcher-wallet",
        content_hash: "HASH",
      },
    ],
  });
  show();
  const sign = await screen.findByRole("button", { name: "Sign award proposal" });
  expect(sign).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(sign);
  await waitFor(() =>
    expect(m.send).toHaveBeenCalledWith({ data: { id: "proposal", signedWire: "SIGNED" } }),
  );
  expect(m.sign).toHaveBeenCalledOnce();
});
it("does not expose a proposal action when disabled or outside review", async () => {
  m.read.mockResolvedValue({ ...data, enabled: false, canPropose: false });
  show();
  await screen.findByText("Devnet award signing is not enabled yet.");
  expect(screen.queryByRole("button", { name: "Review award proposal" })).not.toBeInTheDocument();
});
it("shows errors with retry instead of inventing candidates", async () => {
  m.read.mockRejectedValue(new Error("Not your bounty"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("Not your bounty");
  expect(screen.getByRole("button", { name: "Retry host review" })).toBeInTheDocument();
});
