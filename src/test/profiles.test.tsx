import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { PublicProfilePage } from "@/components/public-profile-page";
import { formatDate } from "@/lib/theses";
import { avatarPath, profileInputSchema, validateAvatarFile } from "@/lib/profile-input";

vi.mock("@/components/research-card", () => ({
  ResearchCard: ({ thesis, controls }: { thesis: { headline: string }; controls?: ReactNode }) => (
    <article>
      <p>{thesis.headline}</p>
      {controls}
    </article>
  ),
}));
vi.mock("@/components/wallet/context", () => ({ useThesisWallet: () => ({ status: "ready" }) }));
vi.mock("@/lib/earnings/dashboard", () => ({
  readCreatorEarnings: vi.fn().mockResolvedValue({
    total_atomic: "900000",
    sent_atomic: "0",
    received_count: 1,
    sent_count: 0,
    rows: [],
  }),
}));
vi.mock("@/components/research-activity", () => ({ ResearchActivity: () => null }));
vi.mock("@/lib/research.functions", () => ({
  portfolioQuery: (id: string) => ({
    queryKey: ["research-portfolio", id],
    queryFn: state.loadPortfolio,
  }),
  likedQuery: (id: string, page: number) => ({
    queryKey: ["liked-theses", id, page],
    queryFn: state.loadLiked,
  }),
  setFeatured: (input: unknown) => state.feature(input),
}));
vi.mock("@/components/reviewer-queue-link", () => ({ ReviewerQueueLink: () => null }));

vi.mock("@/components/profile-follows", () => ({
  ProfileFollows: ({
    renderActions,
  }: {
    renderActions?: (followAction: ReactNode) => ReactNode;
  }) => (
    <div>
      Follow statistics
      {renderActions?.(<button>Follow</button>)}
    </div>
  ),
}));

const state = vi.hoisted(() => ({
  user: null as null | { id: string },
  loadSaved: vi.fn(),
  loadPortfolio: vi.fn(),
  loadLiked: vi.fn(),
  feature: vi.fn(),
  loadPublic: vi.fn(),
  loadFeed: vi.fn(),
  edit: vi.fn(),
  navigate: vi.fn(),
  setProfile: vi.fn(),
}));
const alice = "11111111-1111-4111-8111-111111111111";
const publicProfile = {
  id: alice,
  username: "alice",
  display_name: "Alice",
  bio: "A public biography",
  avatar_url: null,
  created_at: "2026-01-01T00:00:00Z",
};
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => state.navigate,
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: state.user, ready: true, setProfile: state.setProfile }),
}));
vi.mock("@/components/thesis-ui", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  Avatar: ({ name }: { name: string }) => <span>{name} avatar</span>,
  Feed: ({
    theses,
    title,
    empty,
  }: {
    theses: { headline: string }[];
    title: string;
    empty: string;
  }) => (
    <section>
      <h2>{title}</h2>
      {theses.length ? theses.map((t) => <p key={t.headline}>{t.headline}</p>) : <p>{empty}</p>}
    </section>
  ),
}));
vi.mock("@/lib/profile.functions", () => ({
  publicProfileQuery: (username: string) => ({
    queryKey: ["public-profile", username],
    queryFn: state.loadPublic,
  }),
  profileThesesQuery: (id: string, page: number) => ({
    queryKey: ["profile-theses", id, page],
    queryFn: state.loadFeed,
  }),
  savedThesesQuery: (id: string, page: number) => ({
    queryKey: ["saved-theses", id, page],
    queryFn: state.loadSaved,
  }),
  editProfile: (args: unknown) => state.edit(args),
}));
vi.mock("@/lib/avatar-upload", () => ({ uploadAvatar: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: vi.fn() } } }));
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <PublicProfilePage username="alice" />
    </QueryClientProvider>,
  );
  return { ...view, client };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.loadPortfolio.mockResolvedValue({ views: 0, agrees: 0, featured: null });
  state.loadLiked.mockResolvedValue({ theses: [], hasMore: false });
  state.feature.mockResolvedValue(undefined);
  state.loadPublic.mockResolvedValue({
    profile: publicProfile,
    stats: {
      published: 0,
      open: 0,
      resolved: 0,
      expired: 0,
      eligible: 0,
      correct: 0,
      accuracy: null,
    },
  });
  state.loadFeed.mockResolvedValue({ theses: [], hasMore: false });
  state.loadSaved.mockResolvedValue({
    theses: [{ headline: "My private saved thesis" }],
    hasMore: false,
  });
});
afterEach(cleanup);
describe("public profiles and private account controls", () => {
  it("visitors see real zero counts, biography and join date without owner controls", async () => {
    show();
    expect(await screen.findByText("A public biography")).toBeInTheDocument();
    expect(screen.getByText(formatDate(publicProfile.created_at))).toBeInTheDocument();
    expect(
      screen.getByText("No eligible resolved predictions yet.", { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByText("Saved theses · Private")).not.toBeInTheDocument();
    expect(state.loadSaved).not.toHaveBeenCalled();
  });
  it("another signed-in account cannot load the owner's saved list", async () => {
    state.user = { id: "other-user" };
    show();
    await screen.findByText("A public biography");
    expect(state.loadSaved).not.toHaveBeenCalled();
    expect(screen.queryByText("Saved theses · Private")).not.toBeInTheDocument();
  });
  it("the owner can open a private saved feed", async () => {
    state.user = { id: alice };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Saved theses · Private" }));
    expect(await screen.findByText("My private saved thesis")).toBeInTheDocument();
    expect(state.loadSaved).toHaveBeenCalledOnce();
  });
  it("hides a cached private feed immediately after sign-out", async () => {
    state.user = { id: alice };
    const view = show();
    fireEvent.click(await screen.findByRole("button", { name: "Saved theses · Private" }));
    await screen.findByText("My private saved thesis");
    state.user = null;
    view.rerender(
      <QueryClientProvider client={view.client}>
        <PublicProfilePage username="alice" />
      </QueryClientProvider>,
    );
    await screen.findByText("A public biography");
    expect(screen.queryByText("My private saved thesis")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Saved theses · Private" }),
    ).not.toBeInTheDocument();
  });
  it("shows a calculated accuracy and its eligible sample size", async () => {
    state.loadPublic.mockResolvedValue({
      profile: publicProfile,
      stats: {
        published: 8,
        open: 1,
        resolved: 6,
        expired: 1,
        eligible: 2,
        correct: 1,
        accuracy: 50,
      },
    });
    show();
    expect(await screen.findByText("50%")).toBeInTheDocument();
    expect(
      screen.getByText("1 correct out of 2 eligible resolved predictions.", { exact: false }),
    ).toBeInTheDocument();
  });
  it("retains edit values and displays username collisions", async () => {
    state.user = { id: alice };
    state.edit.mockRejectedValue(new Error("That username is taken."));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.getByLabelText("BIO")).toHaveValue("A public biography");
    fireEvent.change(screen.getByLabelText("USERNAME"), { target: { value: "occupied" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That username is taken.");
    expect(screen.getByLabelText("USERNAME")).toHaveValue("occupied");
    expect(state.setProfile).not.toHaveBeenCalled();
  });
  it("successful edits update the session and navigate to the new public URL", async () => {
    state.user = { id: alice };
    state.edit.mockResolvedValue({ ...publicProfile, username: "alice_new" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    fireEvent.change(screen.getByLabelText("USERNAME"), { target: { value: "alice_new" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() =>
      expect(state.navigate).toHaveBeenCalledWith({
        to: "/profile/$username",
        params: { username: "alice_new" },
        replace: true,
      }),
    );
    expect(state.setProfile).toHaveBeenCalledWith(
      expect.objectContaining({ username: "alice_new" }),
    );
  });
  it("shows real portfolio aggregates and links confirmed net earnings", async () => {
    state.user = { id: alice };
    state.loadPortfolio.mockResolvedValue({ views: 1284, agrees: 96, featured: null });
    show();
    const overview = await screen.findByLabelText("Research overview");
    await waitFor(() => expect(overview).toHaveTextContent("1,284"));
    expect(overview).toHaveTextContent("96");
    expect(overview).toHaveTextContent("Net USDC earnings");
    await waitFor(() => expect(overview).toHaveTextContent("0.9 USDC"));
    expect(screen.getByRole("link", { name: "View earnings" })).toHaveAttribute(
      "href",
      "/earnings",
    );
    expect(screen.queryByRole("button", { name: "Tip USDC" })).not.toBeInTheDocument();
  });
  it("liked research is owner-only and disappears immediately at sign-out", async () => {
    state.user = { id: alice };
    state.loadLiked.mockResolvedValue({
      theses: [{ headline: "Private liked research" }],
      hasMore: false,
    });
    const view = show();
    fireEvent.click(await screen.findByRole("button", { name: "Liked · Private" }));
    await screen.findByText("Private liked research");
    state.user = null;
    view.rerender(
      <QueryClientProvider client={view.client}>
        <PublicProfilePage username="alice" />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Private liked research")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Drafts · Private" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Liked · Private" })).not.toBeInTheDocument();
  });
  it("allows the owner to feature a publication from their feed", async () => {
    state.user = { id: alice };
    state.loadFeed.mockResolvedValue({
      theses: [
        {
          id: "slug",
          uuid: "33333333-3333-4333-8333-333333333333",
          headline: "A published analysis",
        },
      ],
      hasMore: false,
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Feature thesis" }));
    await waitFor(() =>
      expect(state.feature).toHaveBeenCalledWith({
        data: { thesisId: "33333333-3333-4333-8333-333333333333" },
      }),
    );
  });
  it("missing usernames get a clear public not-found page", async () => {
    state.loadPublic.mockResolvedValue(null);
    show();
    expect(await screen.findByText("PROFILE NOT FOUND.")).toBeInTheDocument();
    expect(state.loadSaved).not.toHaveBeenCalled();
  });
});
describe("profile input and avatar validation", () => {
  it("normalizes usernames and rejects privileged or oversized fields", () => {
    expect(
      profileInputSchema.parse({
        username: " Alice_NEW ",
        display_name: " Alice ",
        bio: "Hello",
        avatar_url: null,
      }).username,
    ).toBe("alice_new");
    expect(
      profileInputSchema.safeParse({
        username: "alice",
        display_name: "Alice",
        avatar_url: null,
        bio: "x".repeat(281),
      }).success,
    ).toBe(false);
    expect(
      profileInputSchema.safeParse({
        username: "alice",
        display_name: "Alice",
        bio: "Hello",
        avatar_url: null,
        id: "other-account",
      }).success,
    ).toBe(false);
  });
  it("rejects unsupported and oversized uploads", () => {
    expect(() => validateAvatarFile({ type: "image/svg+xml", size: 100 })).toThrow("JPG");
    expect(() => validateAvatarFile({ type: "image/png", size: 3 * 1024 * 1024 })).toThrow("2 MB");
    expect(() => validateAvatarFile({ type: "image/jpeg", size: 100 })).not.toThrow();
  });
  it("accepts only the user's own avatar URL on this project", () => {
    const base = "https://project.supabase.co";
    const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
    expect(
      avatarPath(`${base}/storage/v1/object/public/thesis-avatars/${alice}/${key}`, alice, base),
    ).toBe(`${alice}/${key}`);
    expect(
      avatarPath(
        `https://other.example/storage/v1/object/public/thesis-avatars/${alice}/${key}`,
        alice,
        base,
      ),
    ).toBeNull();
    expect(
      avatarPath(`${base}/storage/v1/object/public/thesis-avatars/other-user/${key}`, alice, base),
    ).toBeNull();
  });
});
