import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import type { ThesisNotification } from "@/lib/notifications";
const state = vi.hoisted(() => ({
  read: vi.fn(),
  mark: vi.fn(),
  user: { id: "owner" } as { id: string } | null,
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/lib/notifications", () => ({
  readNotifications: state.read,
  markNotificationsRead: state.mark,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, onClick }: { children: ReactNode; to: string; onClick?: () => void }) => (
    <a href={to} onClick={onClick}>
      {children}
    </a>
  ),
}));
import { NotificationCenter } from "./notification-center";
import { notificationText } from "@/lib/notification-text";
const note: ThesisNotification = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "tip_received",
  actor_username: "tipper",
  thesis_id: null,
  headline: null,
  net_atomic: "4500000",
  created_at: "2026-10-10T02:00:00Z",
  read_at: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "owner" };
  state.mark.mockResolvedValue(1);
  state.read.mockResolvedValue({ unread_count: 1, rows: [note] });
});
afterEach(cleanup);
function mount() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NotificationCenter />
    </QueryClientProvider>,
  );
}
it("shows the real unread badge, net receipt and earnings link, and marks selected notifications", async () => {
  mount();
  const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
  fireEvent.click(bell);
  await screen.findByText("@tipper tipped you. You received 4.5 USDC.");
  expect(screen.getByRole("link", { name: "View earnings" })).toHaveAttribute("href", "/earnings");
  fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await vi.waitFor(() => expect(state.mark).toHaveBeenCalledWith({ data: { ids: [note.id] } }));
});
it("does not fetch for visitors", () => {
  state.user = null;
  mount();
  expect(state.read).not.toHaveBeenCalled();
  expect(screen.queryByRole("button")).toBeNull();
});
it("shows load errors with retry rather than pretending the inbox is empty", async () => {
  state.read.mockRejectedValue(new Error("Could not load notifications"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Notifications unavailable" }));
  await screen.findByRole("alert");
  expect(screen.queryByText("No notifications yet.")).toBeNull();
});
it("clearly describes uncertain renewals and does not reveal gross amounts", () => {
  expect(notificationText({ ...note, kind: "renewal_attention" })).toMatch(/awaiting verification/);
  expect(notificationText({ ...note, kind: "new_inner_thesian" })).toContain("Inner Thesians");
  expect(notificationText({ ...note, kind: "premium_earned" })).toContain("4.5 USDC");
});
