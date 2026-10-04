import { createFileRoute } from "@tanstack/react-router";
import { TokenDetailPage } from "@/components/token-market";
export const Route = createFileRoute("/tokens/$tokenId")({ component: TokenPage });
function TokenPage() {
  const { tokenId } = Route.useParams();
  return <TokenDetailPage key={tokenId} tokenId={tokenId} />;
}
