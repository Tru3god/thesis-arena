import { useQuery } from "@tanstack/react-query";
import { Feed } from "./thesis-ui";
import { Button } from "./ui/button";
import { thesesQuery } from "@/lib/thesis-db.functions";

export function ConnectedFeed() {
  const feed = useQuery(thesesQuery());
  if (feed.isPending)
    return (
      <section id="feed" className="container-wide feed-section" aria-busy="true">
        <p className="quiet-copy">Loading published theses…</p>
      </section>
    );
  if (feed.isError)
    return (
      <section id="feed" className="container-wide feed-section" role="alert">
        <p>Could not load the community feed.</p>
        <Button variant="outline" onClick={() => void feed.refetch()}>
          Try again
        </Button>
      </section>
    );
  return <Feed theses={feed.data} empty="No published theses yet. Make the first one." />;
}
