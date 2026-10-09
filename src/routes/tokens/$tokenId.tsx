import { createFileRoute } from "@tanstack/react-router";
import { TokenDetailPage } from "@/components/token-market";
export const Route = createFileRoute("/tokens/$tokenId")({
  head: ({ params }) => ({ meta: [
    { title: `Token ${params.tokenId} — THESIS` },
    { name: "description", content: "Token market data and crypto research on THESIS." },
    { property: "og:title", content: `Token ${params.tokenId} — THESIS` },
    { property: "og:description", content: "Token market data and crypto research on THESIS." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: TokenPage,
});
function TokenPage() {
  const { tokenId } = Route.useParams();
  return <TokenDetailPage key={tokenId} tokenId={tokenId} />;
}
