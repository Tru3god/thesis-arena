import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Bookmark, FileText, Lock, PenLine } from "lucide-react";
import { activityQuery } from "@/lib/research.functions";
import { formatDate } from "@/lib/theses";
import { Button } from "./ui/button";
export function ResearchActivity({
  userId,
  owner,
  compact = false,
  onExpand,
}: {
  userId: string;
  owner: boolean;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const [page, setPage] = useState(0);
  const query = useQuery(activityQuery(userId, owner, page));
  const events = compact ? query.data?.events.slice(0, 4) : query.data?.events;
  return (
    <section className="research-activity" aria-label="Research activity">
      <h2>RESEARCH ACTIVITY</h2>
      {query.isPending ? (
        <p aria-busy="true">Loading activity…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>Could not load activity.</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : !events?.length ? (
        <p>No research activity yet.</p>
      ) : (
        <ol className="research-timeline">
          {events.map((event) => (
            <li key={`${event.kind}:${event.event_id}`}>
              {event.kind === "published" ? (
                <FileText size={18} />
              ) : event.kind === "saved" ? (
                <Bookmark size={18} />
              ) : (
                <PenLine size={18} />
              )}
              <div>
                <time dateTime={event.occurred_at}>{formatDate(event.occurred_at)}</time>
                <p>
                  <strong>
                    {event.kind === "published"
                      ? "Published"
                      : event.kind === "saved"
                        ? "Saved"
                        : "Added an update"}
                  </strong>
                  {event.kind === "saved" && <Lock size={12} aria-label="Private" />}
                </p>
                <Link to="/thesis/$id" params={{ id: event.slug }}>
                  {event.headline}
                </Link>
              </div>
            </li>
          ))}
        </ol>
      )}
      {compact && onExpand && (
        <Button variant="ghost" onClick={onExpand}>
          View all activity
        </Button>
      )}
      {!compact && (page > 0 || query.data?.hasMore) && (
        <div className="research-pagination">
          <Button disabled={page === 0} onClick={() => setPage(page - 1)} variant="outline">
            Previous activity
          </Button>
          <span>Page {page + 1}</span>
          <Button
            disabled={!query.data?.hasMore}
            onClick={() => setPage(page + 1)}
            variant="outline"
          >
            Next activity
          </Button>
        </div>
      )}
      {owner && <p className="quiet-copy">Saved research is private to you.</p>}
    </section>
  );
}
