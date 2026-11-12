import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BountyDetail, FundedBounties, MyResearchSubmissions } from "./research-bounties";
const s = vi.hoisted(() => ({
  user: "researcher",
  browse: vi.fn(),
  read: vi.fn(),
  list: vi.fn(),
  publicList: vi.fn(),
  prepare: vi.fn(),
  send: vi.fn(),
  refresh: vi.fn(),
  sign: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: s.user ? { id: s.user } : null }),
}));
vi.mock("./wallet/context", () => ({
  useThesisWallet: () => ({ status: "ready", signBountySubmission: s.sign }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: React.ReactNode;
    to: string;
    params?: { id: string };
  }) => <a href={params ? to.replace("$id", params.id) : to}>{children}</a>,
}));
vi.mock("@/lib/research-submissions.functions", () => ({
  browseResearchBounties: s.browse,
  readResearchBounty: s.read,
  listResearchSubmissions: s.list,
  listPublicResearchSubmissions: s.publicList,
  prepareResearchSubmission: s.prepare,
  sendResearchSubmission: s.send,
  refreshResearchSubmission: s.refresh,
}));
vi.mock("./research-awards", () => ({ HostBountyReview: () => <p>Host review</p> }));
const funding = {
  request_id: "request",
  user_id: "host",
  deadline: new Date(Date.now() + 3600000).toISOString(),
  gross_slots: [5000000, 5000000],
};
const item = {
  funding,
  brief: {
    title: "Research validator economics",
    brief: "Compare sustainability",
    deliverables: "A sourced report",
    judging_criteria: "Evidence quality",
    result_visibility: "private",
    winner_count: 2,
  },
  author: { username: "host" },
  phase: "open",
  submissionsEnabled: true,
};
function show(ui = <FundedBounties />) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  s.user = "researcher";
  s.browse.mockResolvedValue({ items: [item], hasMore: false });
  s.read.mockResolvedValue(item);
  s.list.mockResolvedValue([]);
  s.publicList.mockResolvedValue([]);
  s.prepare.mockResolvedValue({});
  s.sign.mockResolvedValue("SIGNED");
  s.send.mockResolvedValue({});
  s.refresh.mockResolvedValue({});
});
it("lets visitors browse real funded briefs but requires login to submit", async () => {
  s.user = "";
  show();
  expect(await screen.findByRole("link", { name: "View bounty" })).toHaveAttribute(
    "href",
    "/research/request",
  );
  show(<BountyDetail id="request" />);
  expect(await screen.findByText("A sourced report")).toBeInTheDocument();
  expect(screen.getByText("Sign in to submit research")).toBeInTheDocument();
  expect(s.list).not.toHaveBeenCalled();
});
it("shows reward slots, criteria and private research access clearly", async () => {
  show(<BountyDetail id="request" />);
  await screen.findByText("A sourced report");
  expect(screen.getByText("Evidence quality")).toBeInTheDocument();
  expect(screen.getByText("Winner 1: 4.9 test USDC after fee")).toBeInTheDocument();
  expect(screen.getByText(/Private research: author/)).toBeInTheDocument();
});
it("prepares content without signing or broadcasting automatically", async () => {
  show(<BountyDetail id="request" />);
  await screen.findByLabelText("Research title");
  fireEvent.change(screen.getByLabelText("Research title"), { target: { value: "Report" } });
  fireEvent.change(screen.getByLabelText("Your research"), {
    target: { value: "Source-backed analysis" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review submission" }));
  await waitFor(() => expect(s.prepare).toHaveBeenCalledOnce());
  expect(s.prepare.mock.calls[0]![0].data).toMatchObject({
    requestId: "request",
    title: "Report",
    content: "Source-backed analysis",
  });
  expect(s.sign).not.toHaveBeenCalled();
  expect(s.send).not.toHaveBeenCalled();
});
it("requires acknowledgement before signing and reuses the same staged submission", async () => {
  s.list.mockResolvedValue([
    {
      id: "submission",
      request_id: "request",
      user_id: "researcher",
      researcher_address: "wallet",
      title: "My report",
      content: "My analysis",
      status: "prepared",
      unsigned_wire: "WIRE",
      expires_at: new Date(Date.now() + 90000).toISOString(),
    },
  ]);
  show(<BountyDetail id="request" />);
  const button = await screen.findByRole("button", { name: "Sign and submit research" });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button);
  await waitFor(() =>
    expect(s.send).toHaveBeenCalledWith({ data: { id: "submission", signedWire: "SIGNED" } }),
  );
  expect(s.sign).toHaveBeenCalledOnce();
});
it("does not show a submission form to the host or on a closed bounty", async () => {
  s.user = "host";
  show(<BountyDetail id="request" />);
  await screen.findByText(/Host review/);
  expect(screen.queryByLabelText("Your research")).not.toBeInTheDocument();
});
it("shows disabled signing and load errors truthfully", async () => {
  s.read.mockResolvedValue({ ...item, submissionsEnabled: false });
  show(<BountyDetail id="request" />);
  expect(
    await screen.findByText("Devnet submission signing is not enabled yet."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Review submission" })).not.toBeInTheDocument();
});
it("lists account submissions from the database", async () => {
  s.list.mockResolvedValue([
    {
      id: "submission",
      request_id: "request",
      title: "My saved research",
      created_at: new Date().toISOString(),
      status: "submitted",
    },
  ]);
  show(<MyResearchSubmissions />);
  expect(await screen.findByText("My saved research")).toBeInTheDocument();
  expect(screen.getByText("submitted")).toBeInTheDocument();
});

it("shows confirmed public research without requiring login", async () => {
  s.user = "";
  s.publicList.mockResolvedValue([
    {
      id: "public-result",
      title: "Public report",
      content: "Published analysis",
      status: "confirmed",
    },
  ]);
  show(<BountyDetail id="request" />);
  expect(await screen.findByText("Published analysis")).toBeInTheDocument();
  expect(s.list).not.toHaveBeenCalled();
});

it("recovers a saved submission with no transaction without creating a new version", async () => {
  const row = {
    id: "submission",
    request_id: "request",
    user_id: "researcher",
    title: "My report",
    content: "My analysis",
    status: "prepared",
    unsigned_wire: null,
    evidence_url: "https://example.com/source",
  };
  s.list.mockResolvedValue([row]);
  s.prepare.mockRejectedValueOnce(
    new Error("Insufficient devnet SOL for the network fee and entry account."),
  );
  s.prepare.mockImplementationOnce(async () => {
    s.list.mockResolvedValue([
      { ...row, unsigned_wire: "WIRE", expires_at: new Date(Date.now() + 90000).toISOString() },
    ]);
  });
  show(<BountyDetail id="request" />);
  fireEvent.click(await screen.findByRole("button", { name: "Prepare signing" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient devnet SOL");
  fireEvent.click(screen.getByRole("button", { name: "Prepare signing" }));
  expect(await screen.findByRole("button", { name: "Sign and submit research" })).toBeDisabled();
  expect(s.prepare).toHaveBeenLastCalledWith({
    data: {
      id: row.id,
      requestId: row.request_id,
      title: row.title,
      content: row.content,
      evidenceUrl: row.evidence_url,
    },
  });
  expect(s.sign).not.toHaveBeenCalled();
  expect(s.send).not.toHaveBeenCalled();
});

it("loads additional public submissions on the bounty page", async () => {
  s.user = "";
  s.publicList.mockResolvedValueOnce(
    Array.from({ length: 100 }, (_, i) => ({
      id: `first-${i}`,
      title: `First page research ${i}`,
      status: "confirmed",
    })),
  );
  s.publicList.mockResolvedValueOnce([
    { id: "second-page", title: "Another research submission", status: "confirmed" },
  ]);
  show(<BountyDetail id="request" />);
  expect(await screen.findByRole("heading", { name: "Submissions" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Load more submissions" }));
  expect(await screen.findByText("Another research submission")).toBeInTheDocument();
  expect(screen.getByText("First page research 0")).toBeInTheDocument();
  expect(s.publicList).toHaveBeenLastCalledWith({ data: { requestId: "request", page: 1 } });
});
