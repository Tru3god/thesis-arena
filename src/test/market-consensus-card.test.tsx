import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConsensusSummary, MarketConsensusCard } from "@/components/market-consensus";
import { aggregateMarketConsensus, type ConsensusRow } from "@/lib/market-consensus";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQuery: query }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { id: string }; children: React.ReactNode }) => (
    <a href={`/thesis/${params.id}`}>{children}</a>
  ),
}));
vi.mock("@/lib/market-consensus.functions", () => ({
  getMarketConsensus: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const identity = { kind: "coin", tokenId: "solana" } as const;
const now = new Date("2026-12-10T00:00:00Z");
function data() {
  const rows = Array.from(
    { length: 5 },
    (_, i) =>
      ({
        id: String(i),
        slug: `thesis-${i}`,
        author_id: String(i),
        headline: `Public headline ${i}`,
        position: i < 3 ? "Bullish" : "Bearish",
        conviction: 8,
        created_at: "2026-12-09T00:00:00Z",
        expires_at: "2026-12-20T00:00:00Z",
        resolved_at: null,
        status: "published",
        is_demo: false,
        market_token_id: "solana",
        market_identity: null,
      }) satisfies ConsensusRow,
  );
  return aggregateMarketConsensus(rows, identity, now);
}
describe("compact consensus card", () => {
  it("shows the split and conviction with supporting details collapsed", () => {
    render(<ConsensusSummary data={data()} />);
    expect(screen.getByText("Bullish lean")).toBeInTheDocument();
    expect(screen.getByText("60% Bullish")).toBeInTheDocument();
    expect(screen.getByText("40% Bearish")).toBeInTheDocument();
    expect(screen.getByText("5 authors")).toBeInTheDocument();
    expect(screen.getByText("Recency & methodology").closest("details")).not.toHaveAttribute(
      "open",
    );
    expect(screen.getByText("View theses").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Public headline 0").closest("a")).toHaveAttribute(
      "href",
      "/thesis/thesis-0",
    );
  });
  it("does not invent percentages, contributors or a lean for empty results", () => {
    render(<ConsensusSummary data={aggregateMarketConsensus([], identity, now)} />);
    expect(screen.getByText("No active consensus")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText("View theses")).not.toBeInTheDocument();
  });
  it("shows failure instead of stale percentages and permits a read-only retry", () => {
    const refetch = vi.fn();
    query.mockReturnValue({
      isPending: false,
      isError: true,
      data: data(),
      refetch,
    });
    render(<MarketConsensusCard identity={identity} />);
    expect(screen.getByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByText("60% Bullish")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
  it("keys refreshes by exact token identity", () => {
    query.mockReturnValue({ isPending: true });
    render(<MarketConsensusCard identity={identity} />);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["market-consensus", "coin:solana"],
        refetchInterval: 300000,
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });
});
