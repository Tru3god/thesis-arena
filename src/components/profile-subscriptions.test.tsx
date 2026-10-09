import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProfileSubscriptionAction, InnerThesiansCount } from "./profile-subscriptions";
const s = vi.hoisted(() => ({
  viewer: "owner",
  overview: vi.fn(),
  save: vi.fn(),
  members: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ ready: true, user: s.viewer ? { id: s.viewer } : null }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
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
  subscriptionAmount: (price: string) => {
    if (Number(price) < 0.1) throw new Error("Invalid price");
    return "5000000";
  },
}));
function show(children: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      {children}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  s.viewer = "owner";
  s.overview.mockResolvedValue({ count: 7, plan: { id: "plan", amount_atomic: "5000000" } });
  s.save.mockResolvedValue("plan");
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
  it("shows another creator’s price and keeps unimplemented checkout disabled", async () => {
    s.viewer = "viewer";
    show(<ProfileSubscriptionAction creatorId="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(await screen.findByText("5 USDC / month")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Subscribe — coming next" })).toBeDisabled();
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
