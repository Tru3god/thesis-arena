import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedFeed } from "@/components/connected-feed";
import type { FeedInput } from "@/lib/feed-input";
const state = vi.hoisted(() => ({ load: vi.fn(), user: null as null | { id: string } }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/lib/thesis-db.functions", () => ({
  thesisPageQuery: (input: FeedInput, viewerId?: string) => ({
    queryKey: ["theses", input, viewerId],
    queryFn: () => state.load(input),
  }),
}));
vi.mock("@/components/thesis-ui", () => ({
  Feed: ({ theses, empty }: { theses: { headline: string }[]; empty: string }) => (
    <section>
      {theses.length ? theses.map((t) => <p key={t.headline}>{t.headline}</p>) : empty}
    </section>
  ),
}));
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ConnectedFeed searchable />
    </QueryClientProvider>,
  );
}
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.load.mockImplementation(async ({ page }: FeedInput) => ({
    theses: [{ headline: page ? "Older record beyond the first page" : "Latest record" }],
    hasMore: page === 0,
  }));
});
describe("Paginated community feed", () => {
  it("loads older records and resets the page when filters change", async () => {
    show();
    await screen.findByText("Latest record");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Older record beyond the first page");
    fireEvent.click(screen.getByRole("button", { name: "Bearish" }));
    await waitFor(() =>
      expect(state.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 0, position: "Bearish" }),
      ),
    );
    fireEvent.change(screen.getByLabelText("Asset ticker"), { target: { value: "btc" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() =>
      expect(state.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 0, position: "Bearish", ticker: "BTC" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true"),
    );
  });
  it("searches all database records instead of filtering a loaded subset", async () => {
    show();
    await screen.findByText("Latest record");
    fireEvent.change(screen.getByLabelText("Search theses"), {
      target: { value: "independent evidence" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() =>
      expect(state.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "independent evidence", page: 0 }),
      ),
    );
  });
  it("offers a retry on database failure", async () => {
    state.load.mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the community feed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
