import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/hooks/use-session";
import { SiteLayout } from "@/components/thesis-ui";
import { Button } from "@/components/ui/button";
import { reviewerQuery, reviewQueueQuery } from "@/lib/resolution.functions";
import { formatTimestamp } from "@/lib/theses";

export const Route = createFileRoute("/review")({
  head: () => ({
    meta: [{ title: "Independent review — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: ReviewPage,
});
function ReviewPage() {
  const { user, ready } = useSession();
  return (
    <SiteLayout>
      <section className="container-wide resolution-queue">
        <span className="eyebrow">INDEPENDENT VERIFICATION</span>
        <h1>REVIEW QUEUE.</h1>
        <p>
          Evaluate each claim against its immutable original criteria. Your own theses are excluded.
        </p>
        {!ready ? (
          <p>Checking your session…</p>
        ) : !user ? (
          <Button asChild>
            <Link to="/auth" search={{ next: "/review" }}>
              Sign in
            </Link>
          </Button>
        ) : (
          <ReviewerQueue key={user.id} userId={user.id} />
        )}
      </section>
    </SiteLayout>
  );
}
function ReviewerQueue({ userId }: { userId: string }) {
  const role = useQuery(reviewerQuery(userId));
  const [page, setPage] = useState(0);
  const queue = useQuery({ ...reviewQueueQuery(userId, page), enabled: role.data === true });
  if (role.isPending) return <p>Checking reviewer access…</p>;
  if (role.isError)
    return (
      <div role="alert">
        <p>Could not verify reviewer access.</p>
        <Button onClick={() => void role.refetch()}>Retry access check</Button>
      </div>
    );
  if (!role.data)
    return (
      <p>
        This queue is available to designated independent reviewers. An administrator must grant
        reviewer access.
      </p>
    );
  if (queue.isPending) return <p>Loading requests…</p>;
  if (queue.isError)
    return (
      <div role="alert">
        <p>Could not load the review queue.</p>
        <Button onClick={() => void queue.refetch()}>Retry requests</Button>
      </div>
    );
  return (
    <>
      <div className="resolution-history">
        {queue.data.requests.length === 0 ? (
          <p>No pending independent reviews on this page.</p>
        ) : (
          queue.data.requests.map((request) => (
            <article key={request.id}>
              <h2>{request.thesis?.headline ?? "Thesis"}</h2>
              <p>
                {request.thesis?.ticker} · {request.claimed_outcome} claim ·{" "}
                {formatTimestamp(request.created_at)}
              </p>
              <Button asChild>
                <Link to="/thesis/$id" params={{ id: request.thesis?.slug ?? request.thesis_id }}>
                  Read original and review
                </Link>
              </Button>
            </article>
          ))
        )}
      </div>
      <div className="auth-actions">
        <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Previous page
        </Button>
        <span>Page {page + 1}</span>
        <Button variant="outline" disabled={!queue.data.hasMore} onClick={() => setPage(page + 1)}>
          Next page
        </Button>
      </div>
    </>
  );
}
