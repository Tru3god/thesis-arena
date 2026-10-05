import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Lock } from "lucide-react";
import { draftsQuery, deleteDraft } from "@/lib/research.functions";
import { formatDate } from "@/lib/theses";
import { Button } from "./ui/button";
export function ResearchDrafts({ userId }: { userId: string }) {
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState("");
  const query = useQuery(draftsQuery(userId, page));
  const client = useQueryClient();
  const remove = async (id: string) => {
    if (busy || !window.confirm("Delete this unpublished private draft?")) return;
    setBusy(id);
    setError("");
    try {
      await deleteDraft({ data: { id } });
      await client.invalidateQueries({ queryKey: ["research-drafts"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete this draft.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <section>
      <div className="research-section-top">
        <h2>PRIVATE DRAFTS</h2>
        <Button asChild>
          <Link to="/create">New draft</Link>
        </Button>
      </div>
      <p className="quiet-copy">
        <Lock size={14} /> Only you can read or edit these unpublished drafts.
      </p>
      {error && <p role="alert">{error}</p>}
      {query.isPending ? (
        <p>Loading private drafts…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>Could not load your private drafts.</p>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : !query.data.drafts.length ? (
        <p>No drafts yet. Use Save private draft in the thesis editor.</p>
      ) : (
        <div className="research-draft-list">
          {query.data.drafts.map((draft) => (
            <article key={draft.id}>
              <h3>{draft.body.headline || "Untitled draft"}</h3>
              <p className="research-summary">{draft.body.reasoning || "An idea in progress."}</p>
              <small>
                {draft.body.ticker || "No ticker selected"} · Saved {formatDate(draft.updated_at)} ·{" "}
                {draft.body.image_paths.length} images
              </small>
              <div className="research-card-actions">
                <Button asChild variant="outline">
                  <Link to="/drafts/$id" params={{ id: draft.id }}>
                    Continue writing
                  </Link>
                </Button>
                <Button
                  disabled={busy !== null}
                  variant="ghost"
                  onClick={() => void remove(draft.id)}
                >
                  Delete draft
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {(page > 0 || query.data?.hasMore) && (
        <div className="research-pagination">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous drafts
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.hasMore}
            onClick={() => setPage(page + 1)}
          >
            Next drafts
          </Button>
        </div>
      )}
    </section>
  );
}
