import { useSession } from "@/hooks/use-session";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Feed } from "./thesis-ui";
import { Button } from "./ui/button";
import { thesisPageQuery } from "@/lib/thesis-db.functions";
import { feedInputSchema, type FeedInput } from "@/lib/feed-input";

export function ConnectedFeed({
  searchable = false,
  compact = false,
  onFiltersChange,
}: {
  searchable?: boolean;
  compact?: boolean;
  onFiltersChange?: (filters: FeedInput) => void;
}) {
  const { user, ready } = useSession();
  const [filters, setFilters] = useState<FeedInput>(() => feedInputSchema.parse({}));
  const [ticker, setTicker] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const feed = useQuery({
    ...thesisPageQuery(filters, ready ? user?.id : undefined),
    enabled: ready,
  });
  useEffect(() => {
    onFiltersChange?.(filters);
  }, [filters, onFiltersChange]);
  function apply() {
    const parsed = feedInputSchema.safeParse({ ...filters, page: 0, ticker, search });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your filters.");
      return;
    }
    setError("");
    setFilters(parsed.data);
  }
  return (
    <>
      <section className="container-wide feed-tools" aria-label="Filter published theses">
        <div className="filter-group" role="group" aria-label="Filter position">
          {(["All", "Bullish", "Bearish"] as const).map((position) => (
            <Button
              key={position}
              variant={filters.position === position ? "default" : "outline"}
              aria-pressed={filters.position === position}
              onClick={() => setFilters({ ...filters, position, page: 0 })}
            >
              {position}
            </Button>
          ))}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          {searchable && (
            <label>
              Search theses
              <input
                type="search"
                placeholder="Asset, headline or reasoning"
                value={search}
                maxLength={100}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
          <label>
            Asset ticker
            <input
              value={ticker}
              maxLength={10}
              placeholder="e.g. BTC"
              onChange={(e) => setTicker(e.target.value)}
            />
          </label>
          <Button type="submit" variant="outline">
            Apply filters
          </Button>
          {(filters.position !== "All" || filters.ticker || filters.search) && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFilters(feedInputSchema.parse({}));
                setTicker("");
                setSearch("");
                setError("");
              }}
            >
              Clear filters
            </Button>
          )}
        </form>
        {error && <p role="alert">{error}</p>}
      </section>
      {feed.isPending ? (
        <section id="feed" className="container-wide feed-section" aria-busy="true">
          <p className="quiet-copy">Loading published theses…</p>
        </section>
      ) : feed.isError ? (
        <section id="feed" className="container-wide feed-section" role="alert">
          <p>Could not load the community feed.</p>
          <Button variant="outline" onClick={() => void feed.refetch()}>
            Try again
          </Button>
        </section>
      ) : (
        <>
          <Feed
            compact={compact}
            theses={feed.data.theses}
            kicker={
              user && (filters.ticker || filters.search)
                ? "PUBLISHED RECORDS · FOLLOWING FIRST"
                : "PUBLISHED RECORDS · NEWEST FIRST"
            }
            empty={
              filters.position !== "All" || filters.ticker || filters.search
                ? "No published theses match these filters."
                : "No published theses yet. Make the first one."
            }
          />
          {(filters.page > 0 || feed.data.hasMore) && (
            <nav className="container-wide profile-pagination" aria-label="Community feed pages">
              <Button
                variant="outline"
                disabled={filters.page === 0}
                onClick={() => setFilters({ ...filters, page: filters.page - 1 })}
              >
                Previous
              </Button>
              <span>Page {filters.page + 1}</span>
              <Button
                variant="outline"
                disabled={!feed.data.hasMore}
                onClick={() => setFilters({ ...filters, page: filters.page + 1 })}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
