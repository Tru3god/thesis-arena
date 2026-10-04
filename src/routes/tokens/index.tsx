import { createFileRoute } from "@tanstack/react-router";
import { TokenMarketPage } from "@/components/token-market";
export const Route = createFileRoute("/tokens/")({
  head: () => ({ meta: [{ title: "Token markets — THESIS" }] }),
  component: TokenMarketPage,
});
