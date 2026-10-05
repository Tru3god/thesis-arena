import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ResearchCheckout } from "./research-checkout";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  offers: vi.fn(),
  read: vi.fn(),
  pending: vi.fn(),
  prove: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("./wallet-control", () => ({ WalletControl: () => <div>Account wallet</div> }));
vi.mock("@/lib/solana-wallet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/solana-wallet")>()),
  proveConnectedWallet: state.prove,
}));
vi.mock("@/lib/checkout.functions", () => ({
  editionOffers: state.offers,
  readEdition: state.read,
  pendingCheckouts: state.pending,
  prepareCheckout: vi.fn(),
  submitCheckout: vi.fn(),
  finalizeCheckout: vi.fn(),
  createResearchListing: vi.fn(),
  walletStatus: vi.fn(),
}));
function show(authorId = "author") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ResearchCheckout thesisId="11111111-1111-4111-8111-111111111111" authorId={authorId} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  state.user = null;
  state.offers.mockResolvedValue({
    enabled: false,
    editions: [
      {
        id: "edition",
        edition: 2,
        change_summary: "Updated model",
        offers: [
          {
            id: "offer",
            description: "Full research",
            amountAtomic: "10000001",
            asset: { symbol: "USDC", network: "solana", decimals: 6 },
          },
        ],
      },
    ],
  });
  state.read.mockResolvedValue(null);
  state.pending.mockResolvedValue([]);
});
it("shows only public edition metadata and a real price to anonymous visitors", async () => {
  show();
  expect(await screen.findByText("10.000001 USDC")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in to access research" })).toHaveAttribute(
    "href",
    "/auth",
  );
  expect(state.read).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Publish a premium edition" }),
  ).not.toBeInTheDocument();
});
it("does not offer payment signing while purchases are disabled", async () => {
  state.user = { id: "buyer" };
  show();
  expect(await screen.findByText("Purchases are not enabled yet.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Review purchase" })).not.toBeInTheDocument();
  expect(state.prove).not.toHaveBeenCalled();
});
it("loads authorized content without a purchase prompt", async () => {
  state.user = { id: "buyer" };
  state.read.mockResolvedValue({
    content: "Entitlement-protected edition content",
    image_paths: [],
  });
  show();
  expect(await screen.findByText("Entitlement-protected edition content")).toBeInTheDocument();
  expect(screen.queryByText("Purchases are not enabled yet.")).not.toBeInTheDocument();
});
it("allows only the thesis author to open creator publishing", async () => {
  state.user = { id: "author" };
  show();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Publish a premium edition" })).toBeInTheDocument(),
  );
});
