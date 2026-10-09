import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ user: { id: "owner" } as { id: string } | null, read: vi.fn() }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ ready: true, user: state.user }) }));
vi.mock("@/lib/tips/dashboard", () => ({ readTipDashboard: state.read }));
import { TipsDashboard } from "./tips-dashboard";
beforeEach(() => {
  state.user = { id: "owner" };
  vi.clearAllMocks();
  state.read.mockResolvedValue({
    sent_atomic: "1000000",
    earned_atomic: "900000",
    sent_count: 1,
    received_count: 1,
    rows: [
      {
        id: "tip",
        thesis_id: null,
        gross_atomic: "1000000",
        creator_atomic: "900000",
        platform_atomic: "100000",
        signature: "1".repeat(64),
        verified_at: "2026-10-09T03:00:00Z",
      },
    ],
  });
});
afterEach(cleanup);
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TipsDashboard userId="owner" />
    </QueryClientProvider>,
  );
it("shows confirmed net earnings and transaction links, switching to sent history", async () => {
  mount();
  await screen.findByText("Total tip earnings");
  expect(screen.getAllByText("0.9 USDC").length).toBeGreaterThan(0);
  expect(screen.getByText("Profile tip")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View transaction" })).toHaveAttribute(
    "href",
    `https://solscan.io/tx/${"1".repeat(64)}`,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tips sent" }));
  await waitFor(() =>
    expect(state.read).toHaveBeenCalledWith({ data: { direction: "sent", page: 0 } }),
  );
});
it("does not request or render another account's financial history", () => {
  state.user = { id: "visitor" };
  mount();
  expect(state.read).not.toHaveBeenCalled();
  expect(screen.queryByText("Total tip earnings")).not.toBeInTheDocument();
});
it("shows an error rather than fabricated zero earnings on a database failure", async () => {
  state.read.mockRejectedValue(new Error("Could not load tips"));
  mount();
  await screen.findByRole("alert");
  expect(screen.queryByText("0 USDC")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
});
