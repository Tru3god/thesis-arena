import { PageHero } from "@/components/page-hero";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Feed, SiteLayout } from "@/components/thesis-ui";
import { readLocalTheses, type Thesis } from "@/lib/theses";
import { feedInputSchema, type FeedInput } from "@/lib/feed-input";
import { ConnectedFeed } from "@/components/connected-feed";
export const Route = createFileRoute("/explore")({
  head: () => ({
    meta: [
      { title: "Explore crypto theses — THESIS" },
      {
        name: "description",
        content:
          "Find bullish and bearish crypto ideas by asset, position, and reasoning on THESIS.",
      },
      { property: "og:title", content: "Explore crypto theses — THESIS" },
      { property: "og:description", content: "Find the thinking behind crypto calls on THESIS." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Explore,
});
function Explore() {
  const [local, setLocal] = useState<Thesis[]>([]);
  const [filters, setFilters] = useState<FeedInput>(() => feedInputSchema.parse({}));

  useEffect(() => setLocal(readLocalTheses()), []);
  return (
    <SiteLayout>
      <PageHero className="page-intro container-wide">
        <span className="eyebrow">THE IDEAS ARE OUT THERE</span>
        <h1>
          EXPLORE<span className="punctuation">.</span>
        </h1>
        <p>Strong opinions. Clear reasoning. An open record.</p>
      </PageHero>
      <ConnectedFeed searchable onFiltersChange={setFilters} />
      {local.length > 0 && (
        <Feed
          theses={local.filter(
            (thesis) =>
              (filters.position === "All" || thesis.position === filters.position) &&
              (!filters.ticker || thesis.ticker.toUpperCase() === filters.ticker) &&
              `${thesis.asset} ${thesis.ticker} ${thesis.headline} ${thesis.reasoning}`
                .toLowerCase()
                .includes(filters.search.toLowerCase()),
          )}
          title="LOCAL DEMOS."
          kicker="ONLY IN THIS BROWSER"
        />
      )}
    </SiteLayout>
  );
}
