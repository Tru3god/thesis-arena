import { createFileRoute } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Feed, SiteLayout } from "@/components/thesis-ui";
import { readLocalTheses, type Thesis } from "@/lib/theses";
import { thesesQuery } from "@/lib/thesis-db.functions";
const EMPTY_THESES: Thesis[] = [];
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
  const feed = useQuery(thesesQuery());
  const [local, setLocal] = useState<Thesis[]>([]);
  const theses = feed.data ?? EMPTY_THESES;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"All" | "Bullish" | "Bearish">("All");
  useEffect(() => setLocal(readLocalTheses()), []);
  const visible = useMemo(
    () =>
      theses.filter(
        (t) =>
          (filter === "All" || t.position === filter) &&
          `${t.asset} ${t.ticker} ${t.headline} ${t.reasoning}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [theses, filter, query],
  );
  return (
    <SiteLayout>
      <section className="page-intro container-wide">
        <span className="eyebrow">THE IDEAS ARE OUT THERE</span>
        <h1>
          EXPLORE<span className="punctuation">.</span>
        </h1>
        <p>Strong opinions. Clear reasoning. An open record.</p>
      </section>
      <section className="explore-tools container-wide">
        <div className="search-box">
          <Search size={20} />
          <input
            aria-label="Search theses"
            placeholder="Search assets, tickers, or ideas..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              <X size={16} />
            </Button>
          )}
        </div>
        <div className="filter-group" aria-label="Filter position">
          {(["All", "Bullish", "Bearish"] as const).map((value) => (
            <Button
              key={value}
              variant={filter === value ? "default" : "outline"}
              onClick={() => setFilter(value)}
            >
              {value}
            </Button>
          ))}
        </div>
      </section>
      <>
        {feed.isPending ? (
          <p className="container-wide quiet-copy">Loading published theses…</p>
        ) : feed.isError ? (
          <div className="container-wide" role="alert">
            <p>Could not load published theses.</p>
            <Button onClick={() => void feed.refetch()}>Try again</Button>
          </div>
        ) : (
          <Feed
            theses={visible}
            title="IDEAS WORTH READING."
            kicker={`${visible.length} ${visible.length === 1 ? "THESIS" : "THESES"} FOUND`}
          />
        )}
      </>
      {local.length > 0 && (
        <Feed
          theses={local.filter(
            (t) =>
              (filter === "All" || t.position === filter) &&
              `${t.asset} ${t.ticker} ${t.headline} ${t.reasoning}`
                .toLowerCase()
                .includes(query.toLowerCase()),
          )}
          title="LOCAL DEMOS."
          kicker="ONLY IN THIS BROWSER"
        />
      )}
    </SiteLayout>
  );
}
