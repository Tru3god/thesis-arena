import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { aggregateMarketConsensus, type ConsensusIdentity } from "@/lib/market-consensus";
import { TokenMarketPage, TokenDetailPage, PriceChart } from "@/components/token-market";
import { OnchainMarketPage } from "@/components/onchain-market";
import { ThesisMarketTracking } from "@/components/thesis-market-tracking";
import { TokenPicker } from "@/components/token-picker";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  markets: vi.fn(),
  token: vi.fn(),
  onchain: vi.fn(),
  chart: vi.fn(),
  search: vi.fn(),
  watch: vi.fn(),
  status: vi.fn(),
  setWatching: vi.fn(),
  theses: vi.fn(),
  tracking: vi.fn(),
  consensus: vi.fn(),
}));
vi.mock("@/lib/market-consensus.functions", () => ({
  getMarketConsensus: (args: unknown) => state.consensus(args),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@/components/thesis-ui", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  Feed: ({
    compact,
    embedded,
    kicker,
  }: {
    compact?: boolean;
    embedded?: boolean;
    kicker?: string;
  }) => (
    <div data-testid="token-feed" data-compact={compact} data-embedded={embedded}>
      {kicker} Thesis feed
    </div>
  ),
}));
vi.mock("@/components/market-chart", () => ({ MarketChart: () => <div>Price chart</div> }));
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  LineChart: () => <div>Price chart</div>,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { tokenId?: string; network?: string; address?: string };
  }) => (
    <a
      href={
        params?.network
          ? `/onchain/${params.network}/${params.address}`
          : params?.tokenId
            ? `/tokens/${params.tokenId}`
            : to
      }
    >
      {children}
    </a>
  ),
}));
vi.mock("@/lib/market.functions", () => ({
  getMarkets: (args: unknown) => state.markets(args),
  getToken: (args: unknown) => state.token(args),
  getOnchainToken: (args: unknown) => state.onchain(args),
  getTokenChart: (args: unknown) => state.chart(args),
  searchOnchainTokens: (args: unknown) => state.search(args),
  getOnchainChart: (args: unknown) => state.chart(args),
  searchTokens: (args: unknown) => state.search(args),
  getWatchlist: (args: unknown) => state.watch(args),
  watchStatus: (args: unknown) => state.status(args),
  setWatching: (args: unknown) => state.setWatching(args),
  listTokenTheses: (args: unknown) => state.theses(args),
  listOnchainTheses: (args: unknown) => state.theses(args),
  listFollowedOnchainTheses: (args: unknown) => state.theses(args),
  getThesisMarket: (args: unknown) => state.tracking(args),
}));
const history = (
  points: { time: number; price: number }[],
  source = "CoinGecko",
  stale = false,
) => ({ points, source, retrievedAt: "2026-10-04T12:00:00Z", stale });
const token = { id: "bitcoin", name: "Bitcoin", symbol: "btc" };
const quote = {
  ...token,
  price: 100,
  marketCap: null,
  volume: 0,
  change24h: -1,
  rank: 1,
  updatedAt: new Date().toISOString(),
  image: null,
};
const thesis = {
  market_token_id: "bitcoin",
  asset: "Bitcoin",
  ticker: "BTC",
  position: "Bullish",
  target_price: 90,
  target: "90",
  created_at: "2025-01-01T00:00:00Z",
  expires_at: "2025-02-01T00:00:00Z",
};
function show(element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = render(wrap(element));
  return { client, view, rerender: (children: ReactNode) => view.rerender(wrap(children)) };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.consensus.mockImplementation(({ data }: { data: ConsensusIdentity }) =>
    Promise.resolve(aggregateMarketConsensus([], data)),
  );
  state.markets.mockResolvedValue({ coins: [quote], hasMore: false });
  state.token.mockResolvedValue({ token, quote });
  state.chart.mockResolvedValue(history([]));
  state.search.mockResolvedValue({ tokens: [token], hasMore: false });
  state.watch.mockResolvedValue({
    rows: [{ token_id: "bitcoin", created_at: "2026-01-01", quote }],
    hasMore: false,
    quoteError: null,
  });
  state.status.mockResolvedValue(false);
  state.setWatching.mockResolvedValue({ watching: true });
  state.theses.mockResolvedValue({ theses: [], hasMore: false });
  state.tracking.mockResolvedValue({
    thesis,
    token,
    quote: { ...quote, updatedAt: new Date().toISOString() },
  });
});
afterEach(cleanup);
describe("token market and private tracking controls", () => {
  it.each(["catalog", "onchain"])(
    "uses the shared compact embedded feed on %s token pages",
    async (page) => {
      state.theses.mockResolvedValue({ theses: [{ id: "linked" }], hasMore: false });
      state.onchain.mockRejectedValue(new Error("Quote unavailable"));
      show(
        page === "catalog" ? (
          <TokenDetailPage tokenId="bitcoin" />
        ) : (
          <OnchainMarketPage
            network="solana"
            address="So11111111111111111111111111111111111111112"
          />
        ),
      );
      const feed = await screen.findByTestId("token-feed");
      expect(feed).toHaveAttribute("data-compact", "true");
      expect(feed).toHaveAttribute("data-embedded", "true");
      expect(feed).toHaveTextContent("NEWEST FIRST");
      expect(screen.getAllByRole("heading", { name: "THESES ON THIS TOKEN." })).toHaveLength(1);
      expect(screen.queryByRole("heading", { name: "ON THE RECORD." })).not.toBeInTheDocument();
    },
  );
  it("places catalog consensus after the chart and credit, before the thesis feed", async () => {
    show(<TokenDetailPage tokenId="bitcoin" />);
    const card = await screen.findByRole("region", { name: "THESIS Market Consensus" });
    await waitFor(() =>
      expect(state.consensus).toHaveBeenCalledWith({ data: { kind: "coin", tokenId: "bitcoin" } }),
    );
    const chart = screen.getByRole("region", { name: "Token price history" });
    const credit = screen.getByText(/USD quotes · Provider shown/);
    const feed = screen.getByRole("heading", { name: "THESES ON THIS TOKEN." });
    expect(chart.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(credit.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("region", { name: "THESIS Market Consensus" })).toHaveLength(1);
  });
  it("places on-chain consensus before the feed using the normalized network and exact contract even during quote failure", async () => {
    const address = "0x" + "A".repeat(40);
    state.onchain.mockRejectedValue(new Error("Quote unavailable"));
    show(<OnchainMarketPage network="base" address={address} />);
    const card = await screen.findByRole("region", { name: "THESIS Market Consensus" });
    await waitFor(() =>
      expect(state.consensus).toHaveBeenCalledWith({
        data: { kind: "onchain", onchain: { network: "base", address: address.toLowerCase() } },
      }),
    );
    const chart = screen.getByRole("region", { name: "Token price history" });
    const credit = screen.getByText(/USD quotes · Provider shown/);
    const feed = screen.getByRole("heading", { name: "THESES ON THIS TOKEN." });
    expect(chart.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(credit.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("does not request consensus for an invalid on-chain identity", () => {
    show(<OnchainMarketPage network="solana" address="invalid" />);
    expect(screen.getByRole("heading", { name: "Invalid token address." })).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "THESIS Market Consensus" }),
    ).not.toBeInTheDocument();
    expect(state.consensus).not.toHaveBeenCalled();
    expect(state.onchain).not.toHaveBeenCalled();
  });
  it("opens legacy thesis token search from its URL query", async () => {
    show(<TokenMarketPage initialSearch="Jupiter" />);
    await waitFor(() => expect(state.search).toHaveBeenCalledWith({ data: { query: "Jupiter" } }));
    expect(screen.getByRole("textbox")).toHaveValue("Jupiter");
    expect(state.markets).not.toHaveBeenCalled();
  });
  it("uses the same outlined Inspect control for markets and identity-only search results", async () => {
    const { view } = show(<TokenMarketPage />);
    const marketInspect = await screen.findByRole("button", { name: "Inspect Bitcoin" });
    expect(marketInspect).toHaveClass("explorer-inspect");
    const marketRowClass = marketInspect.closest("li")!.className;
    view.unmount();
    state.search.mockResolvedValue({
      tokens: [{ id: "useless-3", name: "Useless Coin", symbol: "useless" }],
      hasMore: false,
    });
    show(<TokenMarketPage initialSearch="useless" />);
    const inspect = await screen.findByRole("button", { name: "Inspect Useless Coin" });
    expect(inspect).toHaveClass("explorer-inspect");
    expect(inspect.closest("li")).toHaveClass(marketRowClass);
    expect(screen.getByText("Price not loaded")).toBeInTheDocument();
    expect(state.token).not.toHaveBeenCalled();
    expect(state.consensus).not.toHaveBeenCalled();
    fireEvent.click(inspect);
    await waitFor(() =>
      expect(state.token).toHaveBeenCalledWith({ data: { tokenId: "useless-3" } }),
    );
    await waitFor(() =>
      expect(state.consensus).toHaveBeenCalledWith({
        data: { kind: "coin", tokenId: "useless-3" },
      }),
    );
    expect(screen.getByRole("region", { name: "THESIS Market Consensus" })).toBeInTheDocument();
  });
  it("offers the four ticker shortcuts and preserves multi-chain results and exact contracts", async () => {
    const sol = {
      id: "solana:So11111111111111111111111111111111111111112",
      name: "Solana token",
      symbol: "sol",
      onchain: { network: "solana", address: "So11111111111111111111111111111111111111112" },
    };
    const eth = {
      id: "ethereum:0x" + "a".repeat(40),
      name: "Ethereum token",
      symbol: "eth",
      onchain: { network: "ethereum", address: "0x" + "a".repeat(40) },
    };
    state.search.mockResolvedValue({ tokens: [sol, eth], source: "CoinGecko", hasMore: false });
    state.onchain.mockResolvedValue({ ...quote, ...sol });
    show(<TokenMarketPage />);
    expect(screen.queryByRole("group", { name: "Filter by network" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "All networks" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    for (const ticker of ["BTC", "ETH", "BNB", "SOL"]) {
      fireEvent.click(screen.getByRole("button", { name: ticker }));
      await waitFor(() =>
        expect(state.search).toHaveBeenLastCalledWith({ data: { query: ticker } }),
      );
      expect(screen.getByRole("textbox")).toHaveValue(ticker);
    }
    await screen.findByText("Solana token");
    expect(screen.getByText("Ethereum token")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Inspect Solana token" }));
    await waitFor(() => expect(state.onchain).toHaveBeenCalledWith({ data: sol.onchain }));
    await waitFor(() =>
      expect(state.consensus).toHaveBeenCalledWith({
        data: { kind: "onchain", onchain: sol.onchain },
      }),
    );
    expect(screen.getByRole("link", { name: "Open token research" })).toHaveAttribute(
      "href",
      `/onchain/solana/${sol.onchain.address}`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.queryByRole("link", { name: "Open token research" })).not.toBeInTheDocument();
  });
  it("recovers a failed chart with Retry and preserves timeframe selection", async () => {
    state.chart
      .mockRejectedValueOnce(new Error("Market data is unavailable. Please retry."))
      .mockResolvedValue(history([{ time: Date.now(), price: 42 }]));
    show(<PriceChart tokenId="bitcoin" />);
    await screen.findByText("Price history could not be refreshed. Please retry.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Price chart");
    fireEvent.click(screen.getByRole("button", { name: "30D" }));
    await waitFor(() =>
      expect(state.chart).toHaveBeenLastCalledWith({ data: { tokenId: "bitcoin", days: 30 } }),
    );
    expect(screen.getByRole("button", { name: "30D" })).toHaveAttribute("aria-pressed", "true");
  });
  it("explains chart rate-limit waits without showing invented history", async () => {
    state.chart.mockRejectedValue(new Error("Market provider is busy. Please retry in a minute."));
    show(<PriceChart tokenId="bitcoin" />);
    await screen.findByText("Price history is temporarily rate-limited. Retry in a minute.");
    expect(screen.queryByText("Price chart")).not.toBeInTheDocument();
  });
  it("labels backup sources and cached timestamps without calling stale history current", async () => {
    state.chart.mockResolvedValue(history([{ time: Date.now(), price: 42 }], "Kraken", true));
    show(<PriceChart tokenId="bitcoin" />);
    await screen.findByText(/Chart source: Kraken/);
    expect(screen.getByText(/Showing cached history/)).toBeInTheDocument();
    expect(screen.getByText(/Retrieved/)).toBeInTheDocument();
  });
  it("still renders chart history when the live quote is unavailable", async () => {
    state.token.mockResolvedValue({
      token,
      quote: null,
      quoteError: "Live quote is unavailable. Price history can still use backup providers.",
    });
    state.chart.mockResolvedValue(history([{ time: Date.now(), price: 42 }], "Coinbase"));
    show(<TokenDetailPage tokenId="bitcoin" />);
    await screen.findByText(/Live quote is unavailable/);
    await screen.findByText(/Chart source: Coinbase/);
    expect(screen.getByText("Price chart")).toBeInTheDocument();
  });
  it("shows actual missing metrics separately from zero and links the unique token", async () => {
    show(<TokenMarketPage />);
    await screen.findByText("Bitcoin");
    expect(screen.getByText("Bitcoin").closest("a")).toHaveAttribute("href", "/tokens/bitcoin");
    expect(state.watch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Inspect Bitcoin" }));
    await screen.findByText("$0.00");
    expect(screen.getByText("—", { selector: ".token-stats dd" })).toBeInTheDocument();
  });
  it("labels retained directory quotes and uses the official logo in the orbit artwork", async () => {
    state.markets.mockResolvedValue({
      coins: [{ ...quote, stale: true }],
      stale: true,
      hasMore: false,
    });
    const { view } = show(<TokenMarketPage />);
    await screen.findByText(/Showing the last successful market snapshot/);
    expect(screen.getByText(/Cached ·/)).toBeInTheDocument();
    expect(view.container.querySelector(".explorer-orbits img")).toHaveAttribute(
      "src",
      "/brand/thesis-logo.svg",
    );
  });
  it("keeps visitor watchlists gated and removes private data immediately at logout", async () => {
    const view = show(<TokenMarketPage />);
    fireEvent.click(screen.getByRole("button", { name: "My watchlist" }));
    expect(screen.getByText("Sign in")).toBeInTheDocument();
    expect(state.watch).not.toHaveBeenCalled();
    state.user = { id: "alice" };
    view.rerender(<TokenMarketPage />);
    await screen.findByText("Bitcoin");
    expect(state.watch).toHaveBeenCalledTimes(1);
    state.user = null;
    view.rerender(<TokenMarketPage />);
    expect(screen.queryByText("Bitcoin")).not.toBeInTheDocument();
    expect(screen.getByText("Sign in")).toBeInTheDocument();
  });
  it("retains removal controls when market quotes fail", async () => {
    state.user = { id: "alice" };
    state.watch.mockResolvedValue({
      rows: [{ token_id: "bitcoin", quote: null }],
      hasMore: false,
      quoteError: "Market quotes are unavailable. Your saved tokens are still here.",
    });
    show(<TokenMarketPage />);
    fireEvent.click(screen.getByRole("button", { name: "My watchlist" }));
    await screen.findByText("Quote unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(state.setWatching).toHaveBeenCalledWith({
        data: { tokenId: "bitcoin", watching: false },
      }),
    );
  });
  it("toggles watch state and refreshes status without a page reload", async () => {
    state.user = { id: "alice" };
    show(<TokenDetailPage tokenId="bitcoin" />);
    const button = await screen.findByRole("button", { name: "Watch token" });
    await waitFor(() => expect(button).not.toBeDisabled());
    state.status.mockResolvedValue(true);
    fireEvent.click(button);
    await screen.findByRole("button", { name: "Unwatch token" });
    expect(state.setWatching).toHaveBeenCalledWith({
      data: { tokenId: "bitcoin", watching: true },
    });
  });
  it("does not turn a post-deadline price comparison into a verified outcome", async () => {
    show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    await screen.findByText("Price is 11.11% above target.");
    expect(screen.getByText(/Deadline passed/)).toBeInTheDocument();
    expect(screen.getByText("Live performance is not a verified outcome.")).toBeVisible();
    expect(screen.queryByText("Prediction correct")).not.toBeInTheDocument();
  });
  it("suppresses comparisons for stale quotes and avoids guessing unresolved token identities", async () => {
    state.tracking.mockResolvedValue({
      thesis,
      token,
      quote: { ...quote, updatedAt: "2000-01-01T00:00:00Z" },
    });
    const view = show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    await screen.findByText(/A fresh quote/);
    expect(screen.queryByText("Price is 11.11% above target.")).not.toBeInTheDocument();
    state.tracking.mockResolvedValue({ thesis, token: null, quote: null });
    view.rerender(<ThesisMarketTracking thesisId="22222222-2222-4222-8222-222222222222" />);
    await screen.findByText(/No unique token matches/);
  });
  it("shows authentic publication movement without duplicate progress figures, and routes mint searches", async () => {
    state.tracking.mockResolvedValue({
      thesis: { ...thesis, target_price: 3 },
      token,
      quote: { ...quote, price: 2, updatedAt: new Date().toISOString() },
      baseline: { price: 1, source: "DexScreener", observedAt: new Date().toISOString() },
    });
    const view = show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    await screen.findByText("Live performance");
    expect(screen.getByText("+100.00%")).toBeVisible();
    expect(screen.getByText("Price is 33.33% below target.")).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText(/Directional movement/)).not.toBeInTheDocument();
    cleanup();
    show(<TokenPicker selected={null} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Discover on-chain/ }));
    fireEvent.change(screen.getByLabelText(/Link a market token/), { target: { value: "JUP" } });
    fireEvent.click(screen.getByRole("button", { name: "Find token" }));
    await waitFor(() => expect(state.search).toHaveBeenCalledWith({ data: { query: "JUP" } }));
  });
  it("keeps supporting detail collapsed without requesting historical evidence on expansion", async () => {
    const view = show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    await screen.findByText("Price is 11.11% above target.");
    await waitFor(() => expect(state.chart).toHaveBeenCalledTimes(1));
    const sections = view.view.container.querySelectorAll("details");
    expect(sections).toHaveLength(2);
    for (const section of sections) expect(section).not.toHaveAttribute("open");
    expect(screen.getByText("Since publication")).toBeVisible();
    expect(screen.getByText(/Sampled history can miss/)).toBeVisible();
    expect(screen.getByText("24H CHANGE")).not.toBeVisible();
    fireEvent.click(screen.getByText("Market details", { exact: true }));
    expect(screen.getByText("24H CHANGE")).toBeVisible();
    fireEvent.click(screen.getByText("Historical target evidence", { exact: true }));
    expect(screen.getByRole("button", { name: "Check historical evidence" })).toBeVisible();
    expect(state.chart).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Check historical evidence" }));
    await waitFor(() => expect(state.chart).toHaveBeenCalledTimes(2));
    expect(state.chart).toHaveBeenLastCalledWith({ data: { tokenId: "bitcoin", days: 90 } });
    expect(
      view.view.container.querySelector(".token-chart")!.compareDocumentPosition(sections[0]!),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
  it("keeps backup attribution visible and does not turn bearish direction into positive price movement", async () => {
    state.tracking.mockResolvedValue({
      thesis: { ...thesis, position: "Bearish", target_price: 90 },
      token,
      quote: { ...quote, source: "Kraken", price: 80, updatedAt: new Date().toISOString() },
      baseline: { price: 100, source: "CoinGecko", observedAt: new Date().toISOString() },
    });
    show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    expect(await screen.findByText("-20.00%")).toBeVisible();
    expect(screen.getByText("Price is 11.11% below target.")).toBeVisible();
    expect(
      screen
        .getAllByText(/Price: Kraken/)
        .some((el) => el.classList.contains("tracking-quote-credit")),
    ).toBe(true);
    expect(screen.getByText("Live performance is not a verified outcome.")).toBeVisible();
  });
  it("labels cached target samples in the collapsed summary without claiming a verified result", async () => {
    const published = Date.now() - 3 * 86400000;
    state.tracking.mockResolvedValue({
      thesis: {
        ...thesis,
        created_at: new Date(published).toISOString(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      },
      token,
      quote,
    });
    state.chart.mockResolvedValue(
      history([{ time: published + 3600000, price: 100 }], "CoinGecko", true),
    );
    show(<ThesisMarketTracking thesisId="11111111-1111-4111-8111-111111111111" />);
    expect(
      await screen.findByText(/Cached history · A returned sample reached target/),
    ).toBeVisible();
    expect(screen.getByText(/Sampled history can miss intraperiod moves/)).toBeVisible();
    expect(screen.queryByText("Prediction correct")).not.toBeInTheDocument();
  });
  it("offers a manual publishing path on provider failure", async () => {
    state.search.mockRejectedValue(new Error("provider unavailable"));
    show(<TokenPicker selected={null} onSelect={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Link a market token/), { target: { value: "btc" } });
    fireEvent.click(screen.getByRole("button", { name: "Find token" }));
    await screen.findByText(/can still enter the asset and ticker manually/);
  });
  it("shows explicit provider errors instead of keeping misleading stale market data", async () => {
    state.markets.mockRejectedValue(new Error("provider unavailable"));
    show(<TokenMarketPage />);
    await screen.findByText(/Markets could not be refreshed/);
    expect(screen.queryByText("$100.00")).not.toBeInTheDocument();
  });
});
