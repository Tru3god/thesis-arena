import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ResearchEditions } from "./research-editions";
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  offers: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: state.user }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/lib/research-editions.functions", () => ({
  editionOffers: state.offers,
  readEdition: state.read,
  createResearchListing: vi.fn(),
}));
function show(authorId = "author") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ResearchEditions thesisId="11111111-1111-4111-8111-111111111111" authorId={authorId} />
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
  expect(await screen.findByText("Purchases are currently unavailable.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Review purchase" })).not.toBeInTheDocument();
});
it("loads authorized content without a purchase prompt", async () => {
  state.user = { id: "buyer" };
  state.read.mockResolvedValue({
    content: "Entitlement-protected edition content",
    image_paths: [],
  });
  show();
  expect(await screen.findByText("Entitlement-protected edition content")).toBeInTheDocument();
  expect(screen.queryByText("Purchases are currently unavailable.")).not.toBeInTheDocument();
});
it("allows only the thesis author to open creator publishing", async () => {
  state.user = { id: "author" };
  show();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Publish a premium edition" })).toBeInTheDocument(),
  );
});

it("cannot restore wallet or payment controls from an old enabled offer response", async () => {
  state.user = { id: "buyer" };
  const response = await state.offers();
  state.offers.mockResolvedValue({ ...response, enabled: true });
  show();
  expect(await screen.findByText("Purchases are currently unavailable.")).toBeInTheDocument();
  for (const name of [
    "Create wallet",
    "Export wallet",
    "Verify wallet",
    "Review purchase",
    "Sign purchase",
    "Check transaction",
  ])
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  expect(screen.queryByText("Research wallet")).not.toBeInTheDocument();
});

it("hides an empty editions section from readers", async () => {
  state.offers.mockResolvedValue({ enabled: false, editions: [] });
  show();
  await waitFor(() => expect(screen.queryByText("Loading editions…")).not.toBeInTheDocument());
  expect(screen.queryByRole("region", { name: "Research editions" })).not.toBeInTheDocument();
});
it("retains author publishing without an empty editions card", async () => {
  state.user = { id: "author" };
  state.offers.mockResolvedValue({ enabled: false, editions: [] });
  show();
  await waitFor(() => expect(screen.queryByText("Loading editions…")).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Publish a premium edition" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Research editions" })).not.toBeInTheDocument();
});
