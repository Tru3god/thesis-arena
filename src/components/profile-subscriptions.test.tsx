import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProfileSubscriptionAction, InnerThesiansCount } from "./profile-subscriptions";
const s = vi.hoisted(() => ({
  viewer: "owner",
  overview: vi.fn(),
  save: vi.fn(),
  members: vi.fn(),
  membership: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ ready: true, user: s.viewer ? { id: s.viewer } : null }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("./research-checkout", () => ({
  ResearchCheckoutAction: ({ label }: { label: string }) => <button>{label}</button>,
}));
vi.mock("./renewal-consent", () => ({
  RenewalConsent: () => <span>Renewal permission controls</span>,
}));
vi.mock("./thesis-ui", () => ({ Avatar: () => <span>Avatar</span> }));
vi.mock("@/lib/subscriptions.functions", () => ({
  subscriptionOverviewQuery: (id: string) => ({
    queryKey: ["subscription-overview", id],
    queryFn: s.overview,
  }),
  innerThesiansQuery: (id: string, viewer: string, page: number) => ({
    queryKey: ["inner-thesians", id, viewer, page],
    queryFn: s.members,
    retry: false,
  }),
  setSubscriptionPrice: s.save,
  myMembershipQuery: (creatorId: string, userId: string) => ({
    queryKey: ["my-membership", creatorId, userId],
    queryFn: s.membership,
  }),
  cancelCreatorMembership: s.cancel,
  subscriptionAmount: (price: string) => {
    if (Number(price) < 0.1) throw new Error("Invalid price");
    return "5000000";
  },
}));
function show(
  children: React.ReactNode,
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  s.viewer = "owner";
  s.overview.mockResolvedValue({ count: 7, plan: { id: "plan", amount_atomic: "5000000" } });
  s.save.mockResolvedValue("plan");
  s.membership.mockResolvedValue(null);
});
describe("profile subscriptions", () => {
  it("lets the owner save a real monthly price without initiating billing", async () => {
    show(<ProfileSubscriptionAction creatorId="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Subscription settings" }));
    const input = await screen.findByLabelText("Monthly price (USDC)");
    expect(input).toHaveValue("5");
    fireEvent.change(input, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save subscription price" }));
    await waitFor(() =>
      expect(s.save).toHaveBeenCalledWith({ data: { requestId: expect.any(String), price: "8" } }),
    );
    expect(await screen.findByText("Subscription price saved.")).toBeInTheDocument();
  });
  it("shows another creator’s real price and subscription checkout action", async () => {
    s.viewer = "viewer";
    show(<ProfileSubscriptionAction creatorId="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(await screen.findByText("5 USDC / month")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Subscribe" })).toHaveLength(1),
    );
    expect(s.save).not.toHaveBeenCalled();
  });
  it("shows the public count and handles subscriber-only denial without exposing members", async () => {
    s.viewer = "viewer";
    s.members.mockRejectedValue(new Error("Denied"));
    show(<InnerThesiansCount creatorId="owner" />);
    const button = await screen.findByRole("button", { name: "7 Inner Thesians" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Only active Inner Thesians");
    expect(screen.queryByText("Avatar")).not.toBeInTheDocument();
  });
});

it("lets a member cancel with explicit acknowledgement and refreshes membership", async () => {
  s.viewer = "viewer";
  s.membership.mockResolvedValue({
    id: "membership",
    status: "active",
    active: true,
    paidUntil: "2026-11-09T12:00:00Z",
  });
  s.cancel.mockImplementation(async () => {
    s.membership.mockResolvedValue({
      id: "membership",
      status: "cancelled",
      active: false,
      paidUntil: "2026-11-09T12:00:00Z",
    });
    return true;
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const proofKey = ["protected-thesis-anchor", "version", "viewer"];
  client.setQueryData(proofKey, { record: "Previously authorised snapshot" });
  show(<ProfileSubscriptionAction creatorId="owner" />, client);
  fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel subscription" }));
  await waitFor(() => expect(s.cancel).toHaveBeenCalledWith({ data: { id: "membership" } }));
  await waitFor(() =>
    expect(screen.queryByText("You are an Inner Thesian.")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(client.getQueryState(proofKey)?.isInvalidated).toBe(true));
  confirm.mockRestore();
});
