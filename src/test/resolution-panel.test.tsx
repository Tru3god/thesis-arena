import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { ResolutionPanel } from "@/components/resolution-panel";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  history: vi.fn(),
  role: vi.fn(),
  claim: vi.fn(),
  review: vi.fn(),
  price: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user, ready: true }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { username: string };
  }) => <a href={params ? `/u/${params.username}` : to}>{children}</a>,
}));
vi.mock("@/lib/resolution.functions", () => ({
  resolutionHistoryQuery: (id: string, page: number) => ({
    queryKey: ["resolution-history", id, page],
    queryFn: state.history,
  }),
  reviewerQuery: (id: string) => ({ queryKey: ["reviewer-access", id], queryFn: state.role }),
  requestResolution: (args: unknown) => state.claim(args),
  reviewResolution: (args: unknown) => state.review(args),
  getPriceEvidence: (args: unknown) => state.price(args),
}));
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222",
  id = "33333333-3333-4333-8333-333333333333";
const metadata = {
  prediction_outcome: null,
  resolution_verified_at: null,
  resolution_source: null,
  resolution_accuracy_eligible: null,
  target_price: 100,
  expires_at: "2027-01-01",
  created_at: "2026-01-01",
  invalidation: "Original invalidation",
};
const pending = {
  id,
  thesis_id: id,
  author_id: alice,
  claimed_outcome: "correct",
  explanation: "Author evidence and original criteria explained thoroughly.",
  evidence_url: "https://example.com/evidence",
  status: "pending",
  created_at: "2026-10-03T00:00:00Z",
  reviewed_at: null,
};
function show(resolved = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ResolutionPanel thesisId={id} authorId={alice} resolved={resolved} />
    </QueryClientProvider>,
  );
  return { view, client };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.user = null;
  state.history.mockResolvedValue({
    requests: [],
    pending: null,
    hasMore: false,
    thesis: metadata,
  });
  state.role.mockResolvedValue(false);
  state.claim.mockResolvedValue(id);
  state.review.mockResolvedValue(id);
});
afterEach(cleanup);
describe("Independent resolution controls", () => {
  it("shows the CoinGecko automatic policy and saved identity without presenting legacy minute rules", async () => {
    state.history.mockResolvedValue({
      requests: [],
      pending: null,
      hasMore: false,
      thesis: metadata,
      automatic: {
        rule: "cg_reach_close",
        provider: "coingecko",
        state: "waiting",
        reference: { kind: "coin", coinId: "bitcoin" },
      },
    });
    show();
    expect(await screen.findByText(/CoinGecko Analyst USD hourly close/)).toBeInTheDocument();
    expect(screen.getByText(/48-hour confirmation policy/)).toBeInTheDocument();
    expect(screen.getByText("CoinGecko coin ID: bitcoin")).toBeInTheDocument();
    expect(screen.queryByText(/Coinbase USD one-minute/)).not.toBeInTheDocument();
  });
  const contractEvidence = {
    provider: "coingecko-onchain",
    product: "solana:So11111111111111111111111111111111111111112",
    identity: { network: "solana", address: "So11111111111111111111111111111111111111112" },
    pool: { network: "solana", address: "11111111111111111111111111111111" },
    tokenSide: "quote",
    poolReserveUsd: 2000,
    poolSelection: "highest_reserve_at_check",
    candle: [1796385540, 95, 110, 90, 105, 1000],
    mode: "deadline",
    price: 105,
    currency: "USD",
    observedAt: "2026-12-04T12:00:00Z",
    checkedAt: "2026-12-04T12:01:00Z",
    source:
      "https://api.coingecko.com/api/v3/onchain/networks/solana/pools/11111111111111111111111111111111/ohlcv/minute",
    target: 100,
    targetMet: true,
  };
  it("shows contract evidence and pins the previewed pool in an independent approval", async () => {
    state.user = { id: bob };
    state.role.mockResolvedValue(true);
    state.price.mockResolvedValue(contractEvidence);
    state.history.mockResolvedValue({
      requests: [pending],
      pending,
      hasMore: false,
      thesis: metadata,
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Check price automatically" }));
    expect(await screen.findByText(/Token: So111/)).toBeInTheDocument();
    expect(screen.getByText(/Token side: quote/)).toBeInTheDocument();
    expect(screen.getByText(/selected at review time/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Review reasoning"), {
      target: {
        value: "Independent review of the original criteria and contract-specific pool evidence.",
      },
    });
    fireEvent.click(screen.getByLabelText(/I checked the original criteria/));
    fireEvent.click(screen.getByLabelText(/Attach a fresh automatic price/));
    fireEvent.submit(screen.getByRole("button", { name: "Approve outcome" }).closest("form")!);
    await waitFor(() =>
      expect(state.review).toHaveBeenCalledWith({
        data: expect.objectContaining({
          includePriceCheck: true,
          pricePool: contractEvidence.pool,
        }),
      }),
    );
  });
  it("removes prior evidence when a new check fails", async () => {
    state.user = { id: bob };
    state.role.mockResolvedValue(true);
    state.price
      .mockResolvedValueOnce(contractEvidence)
      .mockRejectedValueOnce(new Error("Required candle missing."));
    state.history.mockResolvedValue({
      requests: [pending],
      pending,
      hasMore: false,
      thesis: metadata,
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Check price automatically" }));
    await screen.findByText(/Token: So111/);
    expect(screen.getByLabelText(/Attach a fresh automatic price/)).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check price automatically" }));
    await screen.findByText("Required candle missing.");
    expect(screen.queryByText(/Token: So111/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Attach a fresh automatic price/)).toBeDisabled();
  });
  it("continues rendering legacy Coinbase evidence from saved reviews", async () => {
    state.history.mockResolvedValue({
      requests: [
        {
          ...pending,
          status: "approved",
          reviewed_at: "2026-10-03T12:00:00Z",
          price_check: {
            provider: "coinbase",
            product: "BTC-USD",
            mode: "live",
            price: 101,
            currency: "USD",
            observedAt: "2026-10-03T12:00:00Z",
            checkedAt: "2026-10-03T12:00:00Z",
            source: "https://api.exchange.coinbase.com/products/BTC-USD/ticker",
            target: 100,
            targetMet: true,
          },
        },
      ],
      pending: null,
      hasMore: false,
      thesis: metadata,
    });
    show(true);
    expect(await screen.findByText(/BTC-USD: \$101/)).toBeInTheDocument();
    expect(screen.getByText(/Live snapshot/)).toBeInTheDocument();
  });
  it("shows automatic settlement without requiring an independent reviewer", async () => {
    state.history.mockResolvedValue({
      requests: [],
      pending: null,
      hasMore: false,
      thesis: {
        ...metadata,
        prediction_outcome: "correct",
        resolution_verified_at: "2026-10-05T01:00:00Z",
        resolution_accuracy_eligible: true,
        resolution_source: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
      },
      automatic: {
        rule: "reach_close",
        state: "settled",
        note: "Automatically settled from recorded closed-candle evidence.",
        checkedAt: "2026-10-05T01:00:00Z",
      },
    });
    show(true);
    await screen.findByText("AUTOMATIC SETTLEMENT.");
    expect(screen.getAllByText(/Included in historical accuracy/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument();
  });

  it("visitors see public history without submission or price controls", async () => {
    show();
    await screen.findByText("No outcome requests yet.");
    expect(screen.queryByText("SUBMIT AN OUTCOME CLAIM")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Check price automatically" }),
    ).not.toBeInTheDocument();
    expect(state.role).not.toHaveBeenCalled();
  });
  it("authors submit a claim and refresh history without a page reload", async () => {
    state.user = { id: alice };
    state.claim.mockImplementation(async () => {
      state.history.mockResolvedValue({
        requests: [pending],
        pending,
        hasMore: false,
        thesis: metadata,
      });
      return id;
    });
    show();
    await screen.findByText("SUBMIT AN OUTCOME CLAIM");
    fireEvent.change(screen.getByLabelText("Evidence URL"), {
      target: { value: "https://example.com/evidence" },
    });
    fireEvent.change(screen.getByLabelText("Explain the outcome against the original criteria"), {
      target: { value: pending.explanation },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await screen.findByText(/Submitted for independent review/);
    expect(state.claim).toHaveBeenCalledWith({
      data: expect.objectContaining({
        thesisId: id,
        outcome: "correct",
        explanation: pending.explanation,
      }),
    });
    expect(await screen.findByText("Pending claim: correct")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument();
  });
  it("a designated reviewer cannot approve their own pending thesis", async () => {
    state.user = { id: alice };
    state.role.mockResolvedValue(true);
    state.history.mockResolvedValue({
      requests: [pending],
      pending,
      hasMore: false,
      thesis: metadata,
    });
    show();
    await screen.findByText("Pending claim: correct");
    await screen.findByText("Open independent review queue");
    expect(screen.queryByRole("button", { name: "Approve outcome" })).not.toBeInTheDocument();
    expect(state.review).not.toHaveBeenCalled();
  });
  it("an independent reviewer must confirm criteria before approving", async () => {
    state.user = { id: bob };
    state.role.mockResolvedValue(true);
    state.history.mockResolvedValue({
      requests: [pending],
      pending,
      hasMore: false,
      thesis: metadata,
    });
    show();
    await screen.findByRole("button", { name: "Approve outcome" });
    fireEvent.change(screen.getByLabelText("Review reasoning"), {
      target: { value: "Independent evidence and the original criteria were examined." },
    });
    const button = screen.getByRole("button", { name: "Approve outcome" });
    fireEvent.submit(button.closest("form")!);
    await screen.findByRole("alert");
    expect(state.review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/I checked the original criteria/));
    fireEvent.click(screen.getByLabelText(/Original criteria are measurable/));
    fireEvent.submit(button.closest("form")!);
    await waitFor(() =>
      expect(state.review).toHaveBeenCalledWith({
        data: expect.objectContaining({
          requestId: id,
          decision: "approved",
          eligible: true,
          criteriaConfirmed: true,
        }),
      }),
    );
  });
  it("unmeasurable original criteria cannot be opted into accuracy", async () => {
    state.user = { id: bob };
    state.role.mockResolvedValue(true);
    state.history.mockResolvedValue({
      requests: [pending],
      pending,
      hasMore: false,
      thesis: { ...metadata, target_price: null },
    });
    show();
    expect(await screen.findByLabelText(/Original criteria are measurable/)).toBeDisabled();
  });
  it("price provider failure is visible and does not resolve the thesis", async () => {
    state.user = { id: alice };
    state.price.mockRejectedValue(new Error("The price provider is unavailable."));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Check price automatically" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("provider is unavailable");
    expect(state.review).not.toHaveBeenCalled();
    expect(state.claim).not.toHaveBeenCalled();
  });
  it("history failures do not display fabricated resolution data", async () => {
    state.history.mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load resolution history");
    expect(screen.queryByText("No outcome requests yet.")).not.toBeInTheDocument();
  });
  it("verified but excluded results are labeled without owner actions", async () => {
    state.history.mockResolvedValue({
      requests: [],
      pending: null,
      hasMore: false,
      thesis: {
        ...metadata,
        prediction_outcome: "void",
        resolution_verified_at: "2026-10-03",
        resolution_source: "https://example.com",
        resolution_accuracy_eligible: false,
      },
    });
    state.user = { id: alice };
    show(true);
    expect((await screen.findAllByText(/Excluded from accuracy/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument();
  });
});
