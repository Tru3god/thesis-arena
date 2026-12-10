import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { HomeDiscovery } from "@/components/home-discovery";
import { ProfileFollows } from "@/components/profile-follows";
import { discoveryInput, discoveryPlan } from "@/lib/discovery-input";
const state = vi.hoisted(() => ({
  user: null as null | { id: string },
  search: vi.fn(),
  counts: vi.fn(),
  status: vi.fn(),
  set: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
  }: {
    children: ReactNode;
    params?: { username: string };
    to: string;
  }) => <a href={params ? `/u/${params.username}` : to}>{children}</a>,
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/components/connected-feed", () => ({ ConnectedFeed: () => <p>Community feed</p> }));
vi.mock("@/components/thesis-ui", () => ({
  Avatar: () => <span>Avatar</span>,
  Feed: ({ theses, empty }: { theses: { headline: string }[]; empty: string }) => (
    <div>{theses.length ? theses.map((t) => <p key={t.headline}>{t.headline}</p>) : empty}</div>
  ),
}));
vi.mock("@/lib/discovery.functions", () => ({
  discoveryQuery: (term: string, page: number, viewerId?: string) => ({
    queryKey: ["discovery", term, page, viewerId],
    queryFn: () => state.search(term, page, viewerId),
  }),
}));
vi.mock("@/lib/follow.functions", () => ({
  followCountsQuery: (id: string) => ({ queryKey: ["follow-counts", id], queryFn: state.counts }),
  followingQuery: (viewer: string, id: string) => ({
    queryKey: ["following", viewer, id],
    queryFn: state.status,
  }),
  setFollowing: (args: unknown) => state.set(args),
}));
function show(node: ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      {node}
    </QueryClientProvider>,
  );
}
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.counts.mockResolvedValue({ followers: 7, following: 3 });
  state.status.mockResolvedValue(false);
  state.set.mockResolvedValue(true);
  state.search.mockResolvedValue({
    users: [{ id: "alice", username: "alice", display_name: "Alice", avatar_url: null }],
    theses: [{ headline: "Bitcoin prediction" }],
    hasMore: false,
    moreUsers: false,
    ticker: "BTC",
  });
});
describe("Home discovery", () => {
  it("normalizes usernames and tickers while escaping literal underscores", () => {
    expect(discoveryPlan("@Alice_1")).toEqual({ username: "alice\\_1%", ticker: null });
    expect(discoveryPlan("$btc")).toEqual({ username: null, ticker: "BTC" });
    expect(discoveryPlan("btc")).toEqual({ username: "btc%", ticker: "BTC" });
    for (const term of ["", "%", "a,b", "BTC OR 1=1", "@", "a".repeat(26)])
      expect(discoveryInput.safeParse({ term }).success).toBe(false);
  });
  it("keeps the feed until submission, links found users, and restores it on clear", async () => {
    show(<HomeDiscovery />);
    expect(screen.getByText("Community feed")).toBeInTheDocument();
    expect(state.search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("FIND PEOPLE & IDEAS"), { target: { value: "btc" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Bitcoin prediction")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Alice/ })).toHaveAttribute("href", "/u/alice");
    expect(state.search).toHaveBeenCalledWith("btc", 0, undefined);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("Community feed")).toBeInTheDocument();
  });
  it("isolates search ordering by account and restores public results on logout", async () => {
    state.user = { id: "viewer" };
    state.search.mockImplementation(async (_term, _page, viewer) => ({
      users: [],
      theses: [{ headline: viewer ? `Following first for ${viewer}` : "Public newest first" }],
      ticker: "BTC",
      hasMore: false,
      moreUsers: false,
    }));
    const view = show(<HomeDiscovery />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "$BTC" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Following first for viewer");
    state.user = { id: "other-account" };
    view.rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <HomeDiscovery />
      </QueryClientProvider>,
    );
    await screen.findByText("Following first for other-account");
    expect(screen.queryByText("Following first for viewer")).not.toBeInTheDocument();
    state.user = null;
    view.rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <HomeDiscovery />
      </QueryClientProvider>,
    );
    await screen.findByText("Public newest first");
    expect(state.search).toHaveBeenLastCalledWith("$BTC", 0, undefined);
  });
  it("reports search failure rather than empty results", async () => {
    state.search.mockRejectedValue(new Error("offline"));
    show(<HomeDiscovery />);
    fireEvent.change(screen.getByLabelText("FIND PEOPLE & IDEAS"), { target: { value: "BTC" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not search");
  });
});
describe("Profile follows", () => {
  it("shows actual counts publicly and asks visitors to sign in", async () => {
    show(<ProfileFollows userId="alice" />);
    expect(await screen.findByText("7")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to follow" })).toBeInTheDocument();
    expect(state.status).not.toHaveBeenCalled();
  });
  it("hides self-follow controls", async () => {
    state.user = { id: "alice" };
    show(<ProfileFollows userId="alice" />);
    await screen.findByText("7");
    expect(screen.queryByRole("button", { name: "Follow" })).not.toBeInTheDocument();
    expect(state.status).not.toHaveBeenCalled();
  });
  it("follows, refreshes status and counts, then unfollows", async () => {
    state.user = { id: "bob" };
    state.set.mockImplementation(async ({ data }: { data: { following: boolean } }) => {
      state.status.mockResolvedValue(data.following);
      return data.following;
    });
    show(
      <ProfileFollows
        userId="alice"
        renderActions={(followAction) => (
          <div aria-label="Profile primary actions">{followAction}</div>
        )}
      />,
    );
    const button = await screen.findByRole("button", { name: "Follow" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: "Following. Unfollow" })).toBeInTheDocument();
    expect(state.set).toHaveBeenCalledWith({ data: { userId: "alice", following: true } });
    fireEvent.click(screen.getByRole("button", { name: "Following. Unfollow" }));
    await waitFor(() =>
      expect(state.set).toHaveBeenLastCalledWith({ data: { userId: "alice", following: false } }),
    );
    await waitFor(() => expect(state.counts.mock.calls.length).toBeGreaterThan(1));
  });
  it("does not fabricate counts when the database fails", async () => {
    state.counts.mockRejectedValue(new Error("offline"));
    show(<ProfileFollows userId="alice" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load follow counts");
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});
