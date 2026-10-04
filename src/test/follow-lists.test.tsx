import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ProfileFollows } from "@/components/profile-follows";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  list: vi.fn(),
  statuses: vi.fn(),
  set: vi.fn(),
  counts: vi.fn(),
  status: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/components/thesis-ui", () => ({ Avatar: () => <span aria-hidden="true">Avatar</span> }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    onClick,
  }: {
    children: ReactNode;
    to: string;
    params?: { username: string };
    onClick?: () => void;
  }) => (
    <a
      href={params ? `/u/${params.username}` : to}
      onClick={(event) => {
        event.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/lib/follow.functions", () => ({
  followCountsQuery: (id: string) => ({ queryKey: ["follow-counts", id], queryFn: state.counts }),
  followingQuery: (viewer: string, id: string) => ({
    queryKey: ["following", viewer, id],
    queryFn: state.status,
  }),
  followListQuery: (id: string, kind: string, page: number) => ({
    queryKey: ["follow-list", id, kind, page],
    queryFn: () => state.list(id, kind, page),
  }),
  followingListStatusQuery: (viewer: string, ids: string[]) => ({
    queryKey: ["following-list-status", viewer, ids],
    queryFn: () => state.statuses(viewer, ids),
    gcTime: 0,
  }),
  setFollowing: (args: unknown) => state.set(args),
}));
const bob = { id: "bob", username: "bob", display_name: "Bob", avatar_url: null };
const carol = { id: "carol", username: "carol", display_name: "Carol", avatar_url: null };
function show(userId = "alice") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = () => (
    <QueryClientProvider client={client}>
      <ProfileFollows userId={userId} />
    </QueryClientProvider>
  );
  const view = render(wrap());
  return { view, rerender: () => view.rerender(wrap()) };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.counts.mockResolvedValue({ followers: 2, following: 1 });
  state.status.mockResolvedValue(false);
  state.list.mockImplementation(async (_id: string, kind: string, page: number) => ({
    people: page ? [carol] : kind === "followers" ? [bob] : [carol],
    hasMore: !page,
  }));
  state.statuses.mockResolvedValue([]);
  state.set.mockResolvedValue(true);
});
afterEach(cleanup);
describe("clickable follower and following lists", () => {
  it("loads lists only after a count is clicked and allows visitors to browse other profiles", async () => {
    show();
    await screen.findByText("2");
    expect(state.list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "2 Followers" }));
    await screen.findByRole("dialog", { name: "Followers" });
    const person = await screen.findByRole("link", { name: /Bob @bob/ });
    expect(person).toHaveAttribute("href", "/u/bob");
    expect(state.list).toHaveBeenCalledWith("alice", "followers", 0);
    expect(state.statuses).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toBeInTheDocument();
    fireEvent.click(person);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("opens a user's own following list and resets pagination on reopening", async () => {
    state.user = { id: "alice" };
    show();
    await screen.findByText("1");
    fireEvent.click(screen.getByRole("button", { name: "1 Following" }));
    await screen.findByText("@carol");
    expect(state.list).toHaveBeenCalledWith("alice", "following", 0);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(state.list).toHaveBeenCalledWith("alice", "following", 1));
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "1 Following" }));
    expect(await screen.findByText("Page 1")).toBeInTheDocument();
  });
  it("follows and unfollows from another user's list, refreshing counts and membership", async () => {
    state.user = { id: "carol" };
    show();
    state.set.mockImplementation(async ({ data }: { data: { following: boolean } }) => {
      state.statuses.mockResolvedValue(data.following ? [bob.id] : []);
      return data.following;
    });
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    const button = await screen.findByRole("button", { name: "Follow @bob" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const unfollow = await screen.findByRole("button", { name: "Unfollow @bob" });
    await waitFor(() => expect(unfollow).toBeEnabled());
    fireEvent.click(unfollow);
    await waitFor(() =>
      expect(state.set).toHaveBeenLastCalledWith({ data: { userId: "bob", following: false } }),
    );
    await screen.findByRole("button", { name: "Follow @bob" });
    expect(state.counts.mock.calls.length).toBeGreaterThan(1);
    expect(state.list.mock.calls.length).toBeGreaterThan(1);
  });
  it("never offers self-follow and batches statuses for the other visible people", async () => {
    state.user = { id: "carol" };
    state.list.mockResolvedValue({ people: [carol, bob], hasMore: false });
    show();
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    await screen.findByText("You");
    expect(screen.queryByRole("button", { name: "Follow @carol" })).not.toBeInTheDocument();
    await waitFor(() => expect(state.statuses).toHaveBeenCalledWith("carol", ["bob"]));
  });
  it("removes account-specific follow state immediately at logout", async () => {
    state.user = { id: "carol" };
    state.statuses.mockResolvedValue(["bob"]);
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    await screen.findByRole("button", { name: "Unfollow @bob" });
    state.user = null;
    view.rerender();
    expect(screen.queryByRole("button", { name: "Unfollow @bob" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toBeInTheDocument();
  });
  it("shows separate list errors and real empty states", async () => {
    state.list.mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this list");
    expect(screen.queryByText("No followers yet.")).not.toBeInTheDocument();
    state.list.mockResolvedValue({ people: [], hasMore: false });
    fireEvent.click(screen.getByRole("button", { name: "Retry list" }));
    await screen.findByText("No followers yet.");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });
  it("disables ambiguous follow actions when status fails and recovers through retry", async () => {
    state.user = { id: "carol" };
    state.statuses.mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    await screen.findByText(/Could not load your follow statuses/);
    expect(
      screen.getByRole("button", { name: "Follow status unavailable for @bob" }),
    ).toBeDisabled();
    state.statuses.mockResolvedValue(["bob"]);
    fireEvent.click(screen.getByRole("button", { name: "Retry statuses" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Unfollow @bob" })).toBeEnabled(),
    );
  });
  it("reports write failures and preserves the list for retry", async () => {
    state.user = { id: "carol" };
    state.set.mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(screen.getByRole("button", { name: /Followers/ }));
    const button = await screen.findByRole("button", { name: "Follow @bob" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await screen.findByText("Could not update your follow. Please retry.");
    expect(screen.getByText("@bob")).toBeInTheDocument();
  });
});
