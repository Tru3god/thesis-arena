import { useSession } from "@/hooks/use-session";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { discoveryQuery } from "@/lib/discovery.functions";
import { discoveryInput } from "@/lib/discovery-input";
import { Avatar, Feed } from "./thesis-ui";
import { ConnectedFeed } from "./connected-feed";
import { Button } from "./ui/button";

export function HomeDiscovery() {
  const { user, ready } = useSession();
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const result = useQuery({
    ...discoveryQuery(term, page, ready ? user?.id : undefined),
    enabled: !!term && ready,
  });
  return (
    <>
      <section className="container-wide discovery-search" aria-label="Search THESIS">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!input.trim()) {
              setTerm("");
              setError("");
              setPage(0);
              return;
            }
            const parsed = discoveryInput.safeParse({ term: input });
            if (!parsed.success) {
              setError("Enter a username or ticker using letters, numbers or underscores.");
              return;
            }
            setError("");
            setTerm(parsed.data.term);
            setPage(0);
          }}
        >
          <label htmlFor="discovery-term">FIND PEOPLE &amp; IDEAS</label>
          <p>Search usernames by prefix, or theses by exact ticker. Try @tru3god or $BTC.</p>
          <div className="discovery-controls">
            <input
              id="discovery-term"
              type="search"
              value={input}
              maxLength={25}
              placeholder="Username or ticker"
              onChange={(e) => setInput(e.target.value)}
            />
            <Button type="submit">Search</Button>
            {term && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setTerm("");
                  setInput("");
                  setPage(0);
                  setError("");
                }}
              >
                Clear search
              </Button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      </section>
      {!term ? (
        <ConnectedFeed />
      ) : result.isPending ? (
        <div id="feed" className="container-wide profile-empty" aria-busy="true">
          Searching…
        </div>
      ) : result.isError ? (
        <div id="feed" className="container-wide profile-empty" role="alert">
          <p>Could not search.</p>
          <Button onClick={() => void result.refetch()}>Try again</Button>
        </div>
      ) : (
        <div aria-live="polite">
          <section className="container-wide discovery-users">
            <h2>PEOPLE.</h2>
            {result.data.users.length === 0 ? (
              <p>No matching usernames.</p>
            ) : (
              result.data.users.map((profile) => (
                <Link
                  className="discovery-person"
                  key={profile.id}
                  to="/u/$username"
                  params={{ username: profile.username }}
                >
                  <Avatar name={profile.display_name} src={profile.avatar_url} />
                  <span>
                    <strong>{profile.display_name}</strong>
                    <span>@{profile.username}</span>
                  </span>
                </Link>
              ))
            )}
            {result.data.moreUsers && (
              <p>Showing the first 10 people. Type more of the username to narrow your search.</p>
            )}
          </section>
          <Feed
            theses={result.data.theses}
            title="MATCHING THESES."
            kicker={
              result.data.ticker
                ? `TICKER · ${result.data.ticker}${user ? " · FOLLOWING FIRST" : ""}`
                : "SEARCH BY TICKER"
            }
            empty={
              result.data.ticker
                ? "No published theses for this ticker."
                : "Use a ticker such as $BTC to find theses."
            }
          />
          {(page > 0 || result.data.hasMore) && (
            <nav className="container-wide profile-pagination" aria-label="Search result pages">
              <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span>Page {page + 1}</span>
              <Button
                variant="outline"
                disabled={!result.data.hasMore}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </div>
      )}
    </>
  );
}
