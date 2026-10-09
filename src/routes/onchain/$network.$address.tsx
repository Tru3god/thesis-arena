import { createFileRoute } from "@tanstack/react-router";
import { OnchainMarketPage } from "@/components/onchain-market";
export const Route = createFileRoute("/onchain/$network/$address")({
  head: ({ params }) => ({ meta: [
    { title: `${params.network} token ${params.address} — THESIS` },
    { name: "description", content: "On-chain token market data and research on THESIS." },
    { property: "og:title", content: `${params.network} token ${params.address} — THESIS` },
    { property: "og:description", content: "On-chain token market data and research on THESIS." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Page,
});
function Page() {
  const { network, address } = Route.useParams();
  return <OnchainMarketPage network={network} address={address} />;
}
