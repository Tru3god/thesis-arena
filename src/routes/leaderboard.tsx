import { PageHero } from "@/components/page-hero";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteLayout, Mascot } from "@/components/thesis-ui";
export const Route = createFileRoute("/leaderboard")({
  head: () => ({
    meta: [
      { title: "Leaderboard — THESIS" },
      {
        name: "description",
        content:
          "A transparent look at crypto forecasting records, once predictions have been resolved and verified.",
      },
      { property: "og:title", content: "Leaderboard — THESIS" },
      {
        property: "og:description",
        content: "Receipts matter more than popularity. Verified rankings are coming later.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Leaderboard,
});
const categories = [
  "Most accurate forecasters",
  "Most active researchers",
  "Best contrarian calls",
  "Most debated theses",
  "Longest successful streaks",
];
function Leaderboard() {
  return (
    <SiteLayout>
      <PageHero className="page-intro container-wide">
        <span className="eyebrow">THE RECEIPTS, NOT THE HYPE</span>
        <h1>
          LEADERBOARD<span className="punctuation">.</span>
        </h1>
        <p>When the calls resolve, the record speaks.</p>
      </PageHero>
      <section className="leaderboard-body container-wide">
        <div className="leaderboard-list">
          {categories.map((c, i) => (
            <div key={c} className="leaderboard-row">
              <span>{String(i + 1).padStart(2, "0")}</span>
              <h2>{c}</h2>
              <span className="coming-soon">AWAITING VERIFIED RESULTS</span>
            </div>
          ))}
        </div>
        <div className="leaderboard-explainer">
          <Mascot className="leaderboard-mascot" />
          <div>
            <span className="eyebrow">ACCURACY NEEDS EVIDENCE</span>
            <h2>
              NO MADE-UP
              <br />
              WINNERS.
            </h2>
            <p>
              Rankings will use verified outcomes and visible sample sizes. Open predictions aren’t
              counted as losses.
            </p>
            <Button asChild variant="outline">
              <Link to="/explore">
                EXPLORE THE IDEAS <ArrowUpRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
