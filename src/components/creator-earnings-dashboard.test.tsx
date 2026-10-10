import type { ReactNode } from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({ read: vi.fn(), user: { id: "owner" } as { id: string } | null }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/lib/earnings/dashboard", () => ({ readCreatorEarnings: state.read }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
import { CreatorEarningsDashboard } from "./creator-earnings-dashboard";
beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "owner" };
  state.read.mockResolvedValue({
    total_atomic: "9000000",
    tips_atomic: "900000",
    premium_atomic: "1800000",
    subscriptions_atomic: "6300000",
    count: 1,
    rows: [
      {
        id: "one",
        source: "premium",
        net_atomic: "1800000",
        signature: "sig",
        received_at: "2026-10-10T00:00:00Z",
        thesis_id: null,
      },
    ],
  });
});
afterEach(cleanup);
function mount() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CreatorEarningsDashboard userId="owner" />
    </QueryClientProvider>,
  );
}
it("shows net-only totals and transaction links; filters history", async () => {
  mount();
  await screen.findByText("9 USDC");
  expect(screen.queryByText(/gross|platform share/i)).toBeNull();
  expect(screen.getByRole("link", { name: "View transaction" })).toHaveAttribute(
    "href",
    "https://solscan.io/tx/sig",
  );
  fireEvent.click(screen.getByRole("button", { name: "Subscriptions" }));
  await vi.waitFor(() =>
    expect(state.read).toHaveBeenCalledWith({ data: { source: "subscriptions", page: 0 } }),
  );
});
it("shows a retry error instead of fabricated zero earnings", async () => {
  state.read.mockRejectedValue(new Error("Could not load earnings"));
  mount();
  await screen.findByRole("alert");
  expect(screen.queryByText("0 USDC")).toBeNull();
});
it("does not fetch another account history", () => {
  state.user = { id: "someone-else" };
  mount();
  expect(state.read).not.toHaveBeenCalled();
});
