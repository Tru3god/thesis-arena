import { createFileRoute } from "@tanstack/react-router";
import { TokenMarketPage } from "@/components/token-market";
export const Route = createFileRoute("/tokens/")({
  head: () => ({ meta: [{ title: "Token markets — THESIS" }] }),
  validateSearch: (search: Record<string, unknown>): { query?: string } =>
    typeof search["query"] === "string" && search["query"].trim()
      ? { query: search["query"].trim().slice(0, 100) }
      : {},
  component: TokensPage,
});

function TokensPage() {
  const { query } = Route.useSearch();
  return <TokenMarketPage key={query ?? "markets"} initialSearch={query ?? ""} />;
}
