import { tokenPrefillSearch } from "@/lib/thesis-token-prefill";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { routeTree } from "@/routeTree.gen";
import { readLocalTheses, sampleTheses } from "@/lib/theses";

const api = vi.hoisted(() => ({
  protectedRead: vi.fn(),
  publish: vi.fn(),
  detail: vi.fn(),
  list: vi.fn(),
  mine: vi.fn(),
  signedIn: true,
  resolutionReady: false,
  publicProfile: vi.fn(),
  saveDraft: vi.fn(),
  getDraft: vi.fn(),
  deleteDraft: vi.fn(),
  anchorPublish: vi.fn(),
}));
// Keep panel state deterministic while exercising the real detail route's reconciliation.
vi.mock("@/components/resolution-panel", () => ({
  ResolutionPanel: () => (
    <section aria-label="Resolution record">
      {api.resolutionReady ? <h2>RESOLUTION RECORD.</h2> : "Loading resolution record…"}
    </section>
  ),
}));
vi.mock("@/components/thesis-anchor", () => ({
  ThesisAnchor: () => <section aria-label="Publication proof">PROOF OF THESIS</section>,
}));
vi.mock("@/lib/publication-anchor", () => ({ anchorPublishedThesis: api.anchorPublish }));
vi.mock("@/hooks/use-session", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({
    user: api.signedIn ? { id: "verified-user" } : null,
    profile: api.signedIn
      ? { id: "verified-user", username: "alice", display_name: "Alice" }
      : null,
    ready: true,
    error: "",
    retry: vi.fn(),
    setProfile: vi.fn(),
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }),
    }),
  },
}));
vi.mock("@/lib/thesis-db.functions", () => ({
  publishThesis: api.publish,
  thesisPageQuery: () => ({
    queryKey: ["theses", "page"],
    queryFn: async () => ({ theses: await api.list(), hasMore: false }),
  }),
  thesesQuery: () => ({ queryKey: ["theses"], queryFn: api.list }),
  thesisDetailQuery: (id: string) => ({ queryKey: ["thesis", id], queryFn: () => api.detail(id) }),
  myThesesQuery: (id: string) => ({ queryKey: ["my-theses", id], queryFn: api.mine }),
}));

vi.mock("@/lib/protected-thesis.functions", () => ({
  protectedThesisQuery: (thesisId: string, userId: string | undefined) => ({
    queryKey: ["protected-thesis", thesisId, userId],
    queryFn: api.protectedRead,
    gcTime: 0,
  }),
}));
vi.mock("@/lib/research.functions", () => ({
  portfolioQuery: (id: string) => ({
    queryKey: ["research-portfolio", id],
    queryFn: async () => ({ views: 0, agrees: 0, featured: null }),
  }),
  likedQuery: (id: string, page: number) => ({
    queryKey: ["liked-theses", id, page],
    queryFn: async () => ({ theses: [], hasMore: false }),
  }),
  activityQuery: (id: string) => ({
    queryKey: ["research-activity", id],
    queryFn: async () => ({ events: [], hasMore: false }),
  }),
  saveDraft: api.saveDraft,
  getDraft: api.getDraft,
  deleteDraft: api.deleteDraft,
  setFeatured: vi.fn(),
}));
vi.mock("@/lib/profile.functions", () => ({
  publicProfileQuery: (username: string) => ({
    queryKey: ["public-profile", username],
    queryFn: api.publicProfile,
  }),
  profileThesesQuery: (id: string, page: number) => ({
    queryKey: ["profile-theses", id, page],
    queryFn: async () => ({ theses: await api.mine(), hasMore: false }),
  }),
  savedThesesQuery: (id: string) => ({
    queryKey: ["saved-theses", id],
    queryFn: async () => ({ theses: [], hasMore: false }),
  }),
  editProfile: vi.fn(),
}));

const shared = {
  ...sampleTheses[0]!,
  id: "persisted-slug",
  uuid: "database-id",
  authorId: "verified-user",
  author: "Alice",
  handle: "alice_old",
  profileHandle: "alice",
  demo: false,
  commentCount: 7,
};

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const view = render(<RouterProvider router={router} />);
  return { ...view, router, queryClient };
}
function fillForm(container: HTMLElement) {
  const values = {
    asset: "Bitcoin",
    ticker: "btc",
    headline: shared.headline,
    reasoning: shared.reasoning,
    invalidation: shared.invalidation,
    horizon: "12 months",
  };
  for (const [name, value] of Object.entries(values))
    fireEvent.change(container.querySelector(`[name="${name}"]`)!, { target: { value } });
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.signedIn = true;
  api.resolutionReady = false;
  api.anchorPublish.mockResolvedValue("Published. Anchor pending: wallet approval was declined.");
  api.protectedRead.mockResolvedValue(null);
  api.saveDraft.mockResolvedValue({ id: "saved" });
  api.deleteDraft.mockResolvedValue(undefined);
  api.publish.mockResolvedValue({ id: shared.uuid, slug: shared.id, created_at: shared.date });
  api.detail.mockResolvedValue({ thesis: shared, updates: [], comments: [], related: [] });
  api.list.mockResolvedValue([shared]);
  api.mine.mockResolvedValue([shared]);
  api.publicProfile.mockResolvedValue({
    profile: {
      id: "verified-user",
      username: "alice",
      display_name: "Alice",
      bio: null,
      avatar_url: null,
      created_at: "2026-01-01T00:00:00Z",
    },
    stats: {
      published: 1,
      open: 1,
      resolved: 0,
      expired: 0,
      correct: 0,
      eligible: 0,
      accuracy: null,
    },
  });
});
afterEach(cleanup);

describe("publishing journeys", () => {
  it("opens the editor with the selected market token and retains its identity in a draft", async () => {
    const token = { id: "bitcoin", name: "Bitcoin", symbol: "BTC" };
    const search = tokenPrefillSearch(token);
    const view = renderAt(`/create?token=${encodeURIComponent(search.token)}`);
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    expect(view.container.querySelector('[name="asset"]')).toHaveValue("Bitcoin");
    expect(view.container.querySelector('[name="ticker"]')).toHaveValue("BTC");
    fireEvent.click(screen.getByRole("button", { name: /Save private draft/i }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    expect(api.saveDraft.mock.calls[0]![0].data.body.token).toEqual(token);
  });
  it("keeps the selected token in the sign-in return URL", async () => {
    api.signedIn = false;
    const token = { id: "bitcoin", name: "Bitcoin", symbol: "BTC" };
    renderAt(`/create?token=${encodeURIComponent(tokenPrefillSearch(token).token)}`);
    const links = await screen.findAllByRole("link", { name: "Sign in" });
    const link = links.find((item) =>
      decodeURIComponent(item.getAttribute("href")!).includes("token="),
    )!;
    expect(link).toBeDefined();
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain("token=");
    expect(decodeURIComponent(decodeURIComponent(link.getAttribute("href")!))).toContain("bitcoin");
  });
  it("publishes Premium research with a separate preview and an exact USDC price", async () => {
    const view = renderAt("/create");
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    fillForm(view.container);
    fireEvent.change(screen.getByLabelText("Thesis type"), { target: { value: "premium" } });
    fireEvent.change(screen.getByLabelText("Public preview"), {
      target: {
        value: "A safe public overview of the subject, without the private research argument.",
      },
    });
    fireEvent.change(screen.getByLabelText("Unlock price"), { target: { value: "2.50" } });
    fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledOnce());
    expect(api.publish.mock.calls[0]![0].data).toMatchObject({
      access_type: "premium",
      unlock_price_atomic: "2500000",
      reasoning: shared.reasoning,
      public_preview:
        "A safe public overview of the subject, without the private research argument.",
    });
  });
  it.each(["premium", "super"])(
    "retains the selected automatic rule when switching to %s",
    async (mode) => {
      const token = { id: "bitcoin", name: "Bitcoin", symbol: "BTC" };
      const view = renderAt(`/create?token=${encodeURIComponent(tokenPrefillSearch(token).token)}`);
      await screen.findByRole("button", { name: /PUBLISH THESIS/ });
      fillForm(view.container);
      const select = screen.getByRole("combobox", { name: /SETTLEMENT/ });
      fireEvent.change(select, { target: { value: "cg_reach_close" } });
      fireEvent.change(screen.getByLabelText("Thesis type"), { target: { value: mode } });
      expect(select).toBeEnabled();
      expect(select).toHaveValue("cg_reach_close");
      expect(
        screen.getByText("Your target, criteria and detailed price evidence stay protected."),
      ).toBeVisible();
    },
  );
  it("retains access selection and price in unfinished private drafts", async () => {
    renderAt("/create");
    await screen.findByRole("button", { name: "Save private draft" });
    fireEvent.change(screen.getByLabelText("Thesis type"), { target: { value: "premium" } });
    fireEvent.change(screen.getByLabelText("Unlock price"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save private draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledOnce());
    expect(api.saveDraft.mock.calls[0]![0].data.body).toMatchObject({
      access_type: "premium",
      unlock_price: "5",
    });
  });
  it("shows only a preview to signed-out viewers of a Super Thesis", async () => {
    api.signedIn = false;
    api.detail.mockResolvedValue({
      thesis: {
        ...shared,
        accessType: "super",
        reasoning: "A safe public preview of this exclusive research.",
        invalidation: "Full invalidation criteria are available with this research.",
      },
      updates: [],
      comments: [],
      related: [],
    });
    renderAt("/thesis/persisted-slug");
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeEnabled();
    expect(screen.getByText("PUBLIC PREVIEW")).toBeInTheDocument();
    expect(screen.queryByText(shared.reasoning)).not.toBeInTheDocument();
    expect(api.protectedRead).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "DISCUSSION." })).not.toBeInTheDocument();
  });
  it("renders protected content for an authorized owner and clears it on sign-out", async () => {
    api.detail.mockResolvedValue({
      thesis: {
        ...shared,
        accessType: "premium",
        reasoning: "Public preview only.",
        unlockPriceAtomic: "2500000",
      },
      updates: [],
      comments: [],
      related: [],
    });
    api.protectedRead.mockResolvedValue({
      body: {
        reasoning: "Secret original analysis.",
        invalidation: "Secret invalidation.",
        target: "100",
        evidence: [],
      },
      images: [],
      updates: [],
      comments: [],
    });
    const view = renderAt("/thesis/persisted-slug");
    await screen.findByText("Secret original analysis.");
    api.signedIn = false;
    // The lightweight session mock is not a React context; trigger its consumer
    // through the existing query observer to simulate a real session update.
    await act(async () => {
      await view.queryClient.invalidateQueries({ queryKey: ["protected-thesis"] });
    });
    await waitFor(() =>
      expect(screen.queryByText("Secret original analysis.")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Public preview only.")).toBeInTheDocument();
  });
  it("saves unfinished private research without requiring publication fields", async () => {
    const view = renderAt("/create");
    await screen.findByRole("button", { name: "Save private draft" });
    fireEvent.change(view.container.querySelector('[name="headline"]')!, {
      target: { value: "An idea" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save private draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledOnce());
    expect(api.saveDraft).toHaveBeenCalledWith({
      data: {
        id: expect.any(String),
        ownerId: "verified-user",
        body: expect.objectContaining({
          headline: "An idea",
          asset: "",
          horizon: "",
          reasoning: "",
          image_paths: [],
        }),
      },
    });
    expect(api.publish).not.toHaveBeenCalled();
    expect(readLocalTheses()).toHaveLength(0);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save private draft" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save private draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(2));
    expect(api.saveDraft.mock.calls[1]![0].data.id).toBe(api.saveDraft.mock.calls[0]![0].data.id);
  });
  it("restores a private draft and removes it only after successful publication", async () => {
    const id = "55555555-5555-4555-8555-555555555555";
    api.getDraft.mockResolvedValue({
      id,
      body: {
        asset: "Bitcoin",
        ticker: "BTC",
        headline: shared.headline,
        reasoning: shared.reasoning,
        invalidation: shared.invalidation,
        horizon: "12 months",
        target: "",
        deadline: "",
        evidence: "",
        position: "Bullish",
        conviction: 7,
        settlement_rule: "",
        token: null,
        image_paths: [],
      },
    });
    const view = renderAt(`/drafts/${id}`);
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    expect(view.container.querySelector('[name="headline"]')).toHaveValue(shared.headline);
    expect(api.deleteDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith({
        data: expect.objectContaining({ publication_id: id }),
      }),
    );
    await waitFor(() => expect(api.deleteDraft).toHaveBeenCalledWith({ data: { id } }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/thesis/persisted-slug"));
  });
  it("publishes through the backend and navigates to its durable URL", async () => {
    const view = renderAt("/create");
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    fillForm(view.container);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/thesis/persisted-slug"));
    expect(api.publish).toHaveBeenCalledWith({
      data: expect.objectContaining({ ticker: "BTC", horizon: "12 months" }),
    });
    expect(api.anchorPublish).toHaveBeenCalledOnce();
    expect(api.anchorPublish).toHaveBeenCalledWith(
      shared.uuid,
      "verified-user",
      expect.any(Object),
    );
    expect(api.publish.mock.invocationCallOrder[0]!).toBeLessThan(
      api.anchorPublish.mock.invocationCallOrder[0]!,
    );
    expect(readLocalTheses()).toHaveLength(0);
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
  });
  it("reuses the publication ID when a failed request is retried", async () => {
    api.publish.mockRejectedValueOnce(new Error("Connection lost"));
    const view = renderAt("/create");
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    fillForm(view.container);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    });
    await screen.findByText("Connection lost");
    const first = api.publish.mock.calls[0]![0];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    });
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
    expect(api.publish.mock.calls[1]![0].data.publication_id).toBe(first.data.publication_id);
  });
  it("keeps samples in an explicit demo sandbox", async () => {
    renderAt("/demos");
    await screen.findByRole("heading", { name: "TRY THE IDEAS.", level: 1 });
    expect(
      await screen.findByText(/These are separate from the public community record/),
    ).toBeInTheDocument();
    await screen.findByRole("heading", { name: sampleTheses[0]!.headline, level: 3 });
    expect(api.list).not.toHaveBeenCalled();
  });
  it("keeps the form and reports a failed publication without saving locally", async () => {
    api.publish.mockRejectedValue(new Error("Your thesis could not be published."));
    const view = renderAt("/create");
    await screen.findByRole("button", { name: /PUBLISH THESIS/ });
    fillForm(view.container);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /PUBLISH THESIS/ }));
    });
    await screen.findByRole("alert");
    expect(view.router.state.location.pathname).toBe("/create");
    expect(readLocalTheses()).toHaveLength(0);
    expect(screen.getByRole("button", { name: /PUBLISH THESIS/ })).toBeEnabled();
  });
  it("saves and opens a clearly labelled local demo without calling publishing", async () => {
    const view = renderAt("/create");
    await screen.findByRole("button", { name: /SAVE LOCAL DEMO/ });
    fillForm(view.container);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /SAVE LOCAL DEMO/ }));
    });
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
    expect(view.router.state.location.pathname).toMatch(/^\/thesis\/local-/);
    expect(api.publish).not.toHaveBeenCalled();
    expect(api.detail).not.toHaveBeenCalled();
    expect(readLocalTheses()).toHaveLength(1);
    expect(screen.getByText(/This URL is not a public publication/)).toBeInTheDocument();
  });
  it("preserves legacy browser-only UUID links", async () => {
    const id = "33e8d1e5-86ec-40d6-8c93-99c26c4f9c16";
    localStorage.setItem(
      "thesis-demo-posts-v1",
      JSON.stringify([{ ...shared, id, handle: "you", author: "You", uuid: undefined }]),
    );
    renderAt(`/thesis/${id}`);
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
    expect(api.detail).not.toHaveBeenCalled();
    expect(screen.getByText(/This URL is not a public publication/)).toBeInTheDocument();
  });
  it("requires authentication for public publishing but keeps demo saving available", async () => {
    api.signedIn = false;
    renderAt("/create");
    expect(await screen.findByRole("button", { name: /PUBLISH THESIS/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /SAVE LOCAL DEMO/ })).toBeEnabled();
    expect(api.publish).not.toHaveBeenCalled();
  });
  it("shows minimal database records on Home and opens the full thesis", async () => {
    const view = renderAt("/");
    await screen.findByRole("heading", { name: shared.headline, level: 3 });
    expect(view.container.querySelector(".card-engagement")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save thesis" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Read thesis" }));
    await screen.findByRole("heading", { name: shared.headline, level: 1 });
    expect(await screen.findByRole("button", { name: "Save thesis" })).toBeInTheDocument();
    expect(view.container.querySelector(".demo-notice")).not.toBeInTheDocument();
  });
  it("shows the authenticated profile and its database publications", async () => {
    renderAt("/profile");
    await screen.findByRole("heading", { name: shared.headline, level: 3 });
    expect(screen.getByRole("heading", { name: "Alice", level: 1 })).toBeInTheDocument();
    expect(api.mine).toHaveBeenCalled();
  });
});

it("opens the current author profile from the detail identity", async () => {
  const { container } = renderAt("/thesis/persisted-slug");
  const link = await screen.findByRole("link", { name: /Alice.*@alice/ });
  expect(link).toHaveAttribute("href", "/u/alice");
  expect(container.querySelector(".detail-author-identity .avatar")).toBeInTheDocument();
});

it("keeps one resolution and proof panel when preceding content changes during loading", async () => {
  api.detail.mockResolvedValue({
    thesis: { ...shared, evidence: [] },
    updates: [],
    comments: [],
    related: [],
  });
  const view = renderAt("/thesis/persisted-slug");
  await screen.findByRole("heading", { name: shared.headline, level: 1 });
  expect(screen.getAllByText("Loading resolution record…")).toHaveLength(1);
  for (let refresh = 0; refresh < 4; refresh++) {
    api.resolutionReady = refresh > 0;
    await act(async () => {
      view.queryClient.setQueryData(["thesis", "persisted-slug"], {
        thesis: { ...shared, evidence: refresh % 2 ? [] : ["https://example.com/research"] },
        updates: [],
        comments: [],
        related: [],
      });
    });
    await waitFor(() => {
      expect(screen.getAllByLabelText("Resolution record")).toHaveLength(1);
      expect(screen.getAllByLabelText("Publication proof")).toHaveLength(1);
      if (api.resolutionReady) {
        expect(screen.queryByText("Loading resolution record…")).not.toBeInTheDocument();
        expect(screen.getAllByRole("heading", { name: "RESOLUTION RECORD." })).toHaveLength(1);
      }
    });
  }
});
