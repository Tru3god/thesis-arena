import { createFileRoute } from "@tanstack/react-router";
import { BountyDetail } from "@/components/research-bounties";
import { SiteLayout } from "@/components/thesis-ui";

export const Route = createFileRoute("/research_/$id")({
  head: () => ({ meta: [{ title: "Research bounty — THESIS" }] }),
  component: BountyPage,
});

function BountyPage() {
  const { id } = Route.useParams();
  return (
    <SiteLayout>
      <BountyDetail key={id} id={id} />
    </SiteLayout>
  );
}
