import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  ready: true,
  read: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: state.user, ready: state.ready }),
}));
vi.mock("@/lib/earnings/dashboard", () => ({ readCreatorEarnings: state.read }));
vi.mock("./thesis-ui", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
import { EarningsPage } from "./earnings-page";
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.ready = true;
  state.read.mockResolvedValue({
    total_atomic: "900000",
    tips_atomic: "900000",
    premium_atomic: "0",
    subscriptions_atomic: "0",
    count: 1,
    rows: [],
  });
});
afterEach(cleanup);
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EarningsPage />
    </QueryClientProvider>,
  );
it("requires login and never fetches financial history for visitors", () => {
  mount();
  expect(screen.getByRole("heading", { name: "Earnings" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  expect(state.read).not.toHaveBeenCalled();
});
it("waits for authentication without exposing earnings", () => {
  state.ready = false;
  mount();
  expect(screen.getByRole("status")).toHaveTextContent("Loading your account");
  expect(state.read).not.toHaveBeenCalled();
});
it("renders the current account's actual tip earnings and history", async () => {
  state.user = { id: "owner" };
  mount();
  await screen.findAllByText("0.9 USDC");
  expect(screen.getByRole("link", { name: "Back to profile" })).toHaveAttribute("href", "/profile");
  expect(state.read).toHaveBeenCalledWith({ data: { source: "all", page: 0 } });
});
