import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { followListQuery, followingListStatusQuery, setFollowing } from "@/lib/follow.functions";
import type { FollowListKind, FollowListPerson } from "@/lib/follow-list-input";
import { Avatar } from "./thesis-ui";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
export function FollowListDialog({
  userId,
  kind,
  count,
}: {
  userId: string;
  kind: FollowListKind;
  count: number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const title = kind === "followers" ? "Followers" : "Following";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="profile-social-stat">
          <strong>{count ?? "—"}</strong> {title}
        </button>
      </DialogTrigger>
      {open && (
        <DialogContent className="follow-list-dialog">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {kind === "followers"
                ? "People who follow this profile."
                : "People this profile follows."}
            </DialogDescription>
          </DialogHeader>
          <FollowList userId={userId} kind={kind} onNavigate={() => setOpen(false)} />
        </DialogContent>
      )}
    </Dialog>
  );
}
function FollowList({
  userId,
  kind,
  onNavigate,
}: {
  userId: string;
  kind: FollowListKind;
  onNavigate: () => void;
}) {
  const [page, setPage] = useState(0);
  const result = useQuery(followListQuery(userId, kind, page));
  const { user, ready } = useSession();
  return (
    <div className="follow-list-body" aria-busy={result.isPending || result.isFetching}>
      {result.isPending ? (
        <p role="status">Loading {kind}…</p>
      ) : result.isError ? (
        <p role="alert">
          Could not load this list.{" "}
          <Button variant="outline" onClick={() => void result.refetch()}>
            Retry list
          </Button>
        </p>
      ) : (
        <>
          {result.isFetching && <p role="status">Refreshing list…</p>}
          {result.data.people.length ? (
            <FollowPeople
              key={ready ? (user?.id ?? "visitor") : "loading"}
              people={result.data.people}
              viewerId={ready ? (user?.id ?? null) : null}
              sessionReady={ready}
              onNavigate={onNavigate}
            />
          ) : (
            <p>
              {page
                ? "No people on this page. Try the previous page."
                : kind === "followers"
                  ? "No followers yet."
                  : "Not following anyone yet."}
            </p>
          )}
        </>
      )}
      <div className="follow-list-pages">
        <Button
          variant="outline"
          disabled={page === 0 || result.isFetching}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </Button>
        <span>Page {page + 1}</span>
        <Button
          variant="outline"
          disabled={!result.isSuccess || !result.data.hasMore || result.isFetching}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
function FollowPeople({
  people,
  viewerId,
  sessionReady,
  onNavigate,
}: {
  people: FollowListPerson[];
  viewerId: string | null;
  sessionReady: boolean;
  onNavigate: () => void;
}) {
  const client = useQueryClient();
  const [error, setError] = useState("");
  const ids = people.filter((person) => person.id !== viewerId).map((person) => person.id);
  const statuses = useQuery({
    ...followingListStatusQuery(viewerId ?? "", ids),
    enabled: sessionReady && !!viewerId && ids.length > 0,
  });
  const mutation = useMutation({
    mutationFn: ({ userId, following }: { userId: string; following: boolean }) =>
      setFollowing({ data: { userId, following } }),
    onMutate: () => setError(""),
    onSuccess: async () => {
      await Promise.all(
        [
          "follow-list",
          "following",
          "following-list-status",
          "follow-counts",
          "discovery",
          "theses",
          "token-theses",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
    onError: () => {
      setError("Could not update your follow. Please retry.");
      void statuses.refetch();
    },
  });
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {viewerId && statuses.isError && (
        <p role="alert">
          Could not load your follow statuses.{" "}
          <Button variant="outline" onClick={() => void statuses.refetch()}>
            Retry statuses
          </Button>
        </p>
      )}
      <ul className="follow-list-people">
        {people.map((person) => {
          const following = statuses.data?.includes(person.id) === true;
          return (
            <li key={person.id}>
              <Link
                to="/u/$username"
                params={{ username: person.username }}
                className="follow-person"
                onClick={onNavigate}
              >
                <Avatar name={person.display_name} src={person.avatar_url} />
                <span>
                  <strong>{person.display_name}</strong>
                  <small>@{person.username}</small>
                </span>
              </Link>
              {!sessionReady ? (
                <span>Loading account…</span>
              ) : person.id === viewerId ? (
                <span className="quiet-copy">You</span>
              ) : !viewerId ? (
                <Button asChild variant="outline">
                  <Link to="/auth" search={{ next: `/u/${person.username}` }} onClick={onNavigate}>
                    Sign in to follow
                  </Link>
                </Button>
              ) : (
                <Button
                  variant={following ? "outline" : "default"}
                  disabled={!statuses.isSuccess || mutation.isPending}
                  aria-pressed={statuses.isSuccess ? following : undefined}
                  aria-label={
                    statuses.isSuccess
                      ? `${following ? "Unfollow" : "Follow"} @${person.username}`
                      : `Follow status unavailable for @${person.username}`
                  }
                  onClick={() => mutation.mutate({ userId: person.id, following: !following })}
                >
                  {mutation.isPending && mutation.variables?.userId === person.id
                    ? "Saving…"
                    : !statuses.isSuccess
                      ? statuses.isError
                        ? "Unavailable"
                        : "Checking…"
                      : following
                        ? "Unfollow"
                        : "Follow"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
