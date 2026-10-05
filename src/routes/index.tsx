import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUpRight, Plus, Asterisk } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Mascot, SiteLayout } from "@/components/thesis-ui";
import { HomeDiscovery } from "@/components/home-discovery";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "THESIS — Everyone has a thesis. Do you?" },
      {
        name: "description",
        content:
          "An open arena for crypto ideas, conviction and receipts. Explore the thinking behind each call.",
      },
      { property: "og:title", content: "THESIS — Everyone has a thesis. Do you?" },
      {
        property: "og:description",
        content: "An open arena for crypto ideas, conviction and receipts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});
function Index() {
  return (
    <SiteLayout>
      <section className="hero">
        <div className="container-wide hero-inner">
          <div className="hero-main">
            <div className="hero-eyebrow">
              <Asterisk className="hero-star" size={19} aria-hidden="true" /> THE OPEN ARENA FOR
              CRYPTO IDEAS <span className="hero-edition">/ EST. 2026</span>
            </div>
            <h1>
              EVERYONE
              <br />
              HAS A THESIS.
              <br />
              <em>DO YOU?</em>
            </h1>
            <div className="hero-lower">
              <p>An open arena for crypto ideas, conviction and receipts.</p>
              <div className="hero-ctas">
                <Button asChild size="lg" className="hero-primary">
                  <Link to="/create">
                    MAKE A THESIS <ArrowUpRight size={20} />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="hero-secondary">
                  <Link to="/explore">
                    EXPLORE THESIS <ArrowUpRight size={20} />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
          <Mascot className="hero-mascot" />
          <a href="#feed" className="hero-scroll" aria-label="Scroll to the community feed">
            <ArrowDown size={19} />
            <span>SCROLL TO EXPLORE</span>
          </a>
        </div>
      </section>
      <div className="ticker-strip">
        <div className="container-wide ticker-inner">
          <span>THINK OUT LOUD.</span>
          <Plus size={14} />
          <span>BACK YOUR CONVICTION.</span>
          <Plus size={14} />
          <span>KEEP THE RECEIPTS.</span>
          <span className="ticker-end">
            NO HINDSIGHT EDITS <ArrowUpRight size={15} />
          </span>
        </div>
      </div>
      <HomeDiscovery />
      <section className="closing-band">
        <div className="container-wide closing-inner">
          <span className="eyebrow">YOUR NEXT IDEA STARTS HERE</span>
          <h2>
            GOOD IDEAS
            <br />
            DESERVE <em>DAYLIGHT.</em>
          </h2>
          <Button asChild size="lg" variant="outline">
            <Link to="/create">
              MAKE A THESIS <ArrowUpRight />
            </Link>
          </Button>
        </div>
      </section>
    </SiteLayout>
  );
}
