import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ResearchHub } from "./research-hub";
const state = vi.hoisted(() => ({
  user: "11111111-1111-4111-8111-111111111111",
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  browse: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: state.user ? { id: state.user } : null, ready: true }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("./thesis-ui", () => ({
  SiteLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/research-hub.functions", () => ({
  listResearchRequests: state.list,
  saveResearchRequest: state.save,
  deleteResearchRequest: state.remove,
}));
vi.mock("@/lib/research-submissions.functions", () => ({
  browseResearchBounties: state.browse,
  listResearchSubmissions: vi.fn().mockResolvedValue([]),
}));
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ResearchHub />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  state.user = "11111111-1111-4111-8111-111111111111";
  state.list.mockResolvedValue({ items: [], hasMore: false });
  state.browse.mockResolvedValue({ items: [], hasMore: false });
  state.save.mockResolvedValue({});
});
it("requires sign-in and never retrieves another person's drafts", () => {
  state.user = "";
  show();
  expect(screen.getByText("Sign in")).toBeInTheDocument();
  expect(state.list).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Create bounty" })).not.toBeInTheDocument();
});
it("shows truthful empty states without a deposit or award button", async () => {
  show();
  await screen.findByText("No research drafts");
  fireEvent.click(screen.getByRole("button", { name: "Browse" }));
  expect(await screen.findByText("No funded research requests yet")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /fund|pay|award/i })).not.toBeInTheDocument();
});
it("saves a real multi-winner brief without author, funded status or a payment instruction", async () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Create bounty" }));
  fireEvent.change(screen.getByLabelText("Research title"), {
    target: { value: "Solana research" },
  });
  fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Compare adoption" } });
  fireEvent.change(screen.getByLabelText("Deliverables"), { target: { value: "Research report" } });
  fireEvent.change(screen.getByLabelText("Judging criteria"), {
    target: { value: "Evidence quality" },
  });
  fireEvent.change(screen.getByLabelText("Intended number of winners"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Deadline (your local time)"), {
    target: { value: "2027-01-01T12:00" },
  });
  expect(screen.getByText("Winner 3: 32.666667 USDC")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  const data = state.save.mock.calls[0]![0].data;
  expect(data.winner_count).toBe(3);
  expect(data.revision).toBe(0);
  expect(data.kind).toBe("bounty");
  expect(data.user_id).toBeUndefined();
  expect(data.status).toBeUndefined();
  expect(data.transaction).toBeUndefined();
});
it("keeps commissions to one researcher", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Commission research" }));
  expect(screen.getByRole("dialog", { name: "Draft commission" })).toBeInTheDocument();
  expect(screen.queryByLabelText("Intended number of winners")).not.toBeInTheDocument();
});
it("retains the brief after a failed save and presents a useful error", async () => {
  state.save.mockRejectedValue(
    new Error("This draft changed elsewhere. Reload your requests before editing it."),
  );
  show();
  fireEvent.click(screen.getByRole("button", { name: "Create bounty" }));
  for (const [label, value] of [
    ["Research title", "Title"],
    ["Brief", "Brief"],
    ["Deliverables", "Report"],
    ["Judging criteria", "Evidence"],
    ["Deadline (your local time)", "2027-01-01T12:00"],
  ])
    fireEvent.change(screen.getByLabelText(label!), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Research title")).toHaveValue("Title");
  expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
});
