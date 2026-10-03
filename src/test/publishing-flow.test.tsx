import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { routeTree } from "@/routeTree.gen";
import { readLocalTheses, sampleTheses } from "@/lib/theses";

const api = vi.hoisted(() => ({
  publish: vi.fn(),
  detail: vi.fn(),
  list: vi.fn(),
  mine: vi.fn(),
  signedIn: true,
  publicProfile: vi.fn(),
}));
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
  it("shows database thesis data and comment counts on the home feed", async () => {
    const view = renderAt("/");
    await screen.findByRole("heading", { name: shared.headline, level: 3 });
    expect(view.container.querySelector(".card-engagement")).toHaveTextContent("7");
    expect(view.container.querySelector(".demo-notice")).not.toBeInTheDocument();
  });
  it("shows the authenticated profile and its database publications", async () => {
    renderAt("/profile");
    await screen.findByRole("heading", { name: shared.headline, level: 3 });
    expect(screen.getByRole("heading", { name: /Alice\s*\./, level: 1 })).toBeInTheDocument();
    expect(api.mine).toHaveBeenCalled();
  });
});

it("opens the current author profile from the detail identity", async () => {
  const { container } = renderAt("/thesis/persisted-slug");
  const link = await screen.findByRole("link", { name: /Alice.*@alice/ });
  expect(link).toHaveAttribute("href", "/u/alice");
  expect(container.querySelector(".detail-author-identity .avatar")).toBeInTheDocument();
});
