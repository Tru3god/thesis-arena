import { Check } from "lucide-react";
import { InnerThesiansCount } from "./profile-subscriptions";
import { FollowListDialog } from "./follow-list-dialog";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { followCountsQuery, followingQuery, setFollowing } from "@/lib/follow.functions";
import { Button } from "./ui/button";

export function ProfileFollows({
  userId,
  renderActions,
}: {
  userId: string;
  renderActions?: (followAction: ReactNode) => ReactNode;
}) {
  const { user, ready } = useSession();
  const client = useQueryClient();
  const [error, setError] = useState("");
  const counts = useQuery(followCountsQuery(userId));
  const status = useQuery({
    ...followingQuery(user?.id ?? "", userId),
    enabled: ready && !!user && user.id !== userId,
  });
  const mutation = useMutation({
    mutationFn: (following: boolean) => setFollowing({ data: { userId, following } }),
    onMutate: () => setError(""),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["following"] }),
        client.invalidateQueries({ queryKey: ["follow-counts"] }),
        client.invalidateQueries({ queryKey: ["follow-list"] }),
        client.invalidateQueries({ queryKey: ["following-list-status"] }),
        ...["discovery", "theses", "token-theses"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ]);
    },
    onError: () => {
      setError("Could not update your follow. Please retry.");
      void status.refetch();
      void counts.refetch();
    },
  });
  const followAction =
    ready &&
    user?.id !== userId &&
    (!user ? (
      <Button asChild variant="outline">
        <Link
          to="/auth"
          search={{ next: typeof window === "undefined" ? "/" : window.location.pathname }}
        >
          Sign in to follow
        </Link>
      </Button>
    ) : status.isError ? (
      <Button variant="outline" onClick={() => void status.refetch()}>
        Retry follow status
      </Button>
    ) : (
      <Button
        variant={status.data ? "outline" : "default"}
        disabled={status.isPending || mutation.isPending}
        aria-label={mutation.isPending ? "Saving…" : status.data ? "Following. Unfollow" : "Follow"}
        aria-pressed={!!status.data}
        onClick={() => mutation.mutate(!status.data)}
      >
        {mutation.isPending ? (
          "Saving…"
        ) : status.data ? (
          <>
            <Check size={16} aria-hidden="true" /> Following
          </>
        ) : (
          "Follow"
        )}
      </Button>
    ));
  return (
    <div className="profile-social">
      <div
        className="profile-follow-counts"
        aria-label="Follow statistics"
        aria-busy={counts.isPending}
      >
        <FollowListDialog
          userId={userId}
          kind="followers"
          count={counts.isSuccess ? counts.data.followers : undefined}
        />
        <FollowListDialog
          userId={userId}
          kind="following"
          count={counts.isSuccess ? counts.data.following : undefined}
        />
        <InnerThesiansCount creatorId={userId} />
      </div>
      {counts.isError && (
        <p role="alert">
          Could not load follow counts. <button onClick={() => void counts.refetch()}>Retry</button>
        </p>
      )}
      {renderActions ? renderActions(followAction) : followAction}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
