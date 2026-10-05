import { createFileRoute } from "@tanstack/react-router";
import { OnchainMarketPage } from "@/components/onchain-market";
export const Route = createFileRoute("/onchain/$network/$address")({ component: Page });
function Page() {
  const { network, address } = Route.useParams();
  return <OnchainMarketPage network={network} address={address} />;
}
