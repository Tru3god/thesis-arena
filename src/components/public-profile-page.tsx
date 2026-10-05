import { ProfileShare } from "./profile-share";
import { ReviewerQueueLink } from "./reviewer-queue-link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, Feed, SiteLayout } from "@/components/thesis-ui";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { ProfileFollows } from "./profile-follows";
import { ProfileEditor } from "@/components/profile-editor";
import { useSession } from "@/hooks/use-session";
import { publicProfileQuery, profileThesesQuery, savedThesesQuery } from "@/lib/profile.functions";
import { type Thesis, formatDate } from "@/lib/theses";

export function PublicProfilePage({
  username,
  local = [],
}: {
  username: string;
  local?: Thesis[];
}) {
  const { user, ready } = useSession();
  const result = useQuery(publicProfileQuery(username));
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"published" | "saved">("published");
  const [page, setPage] = useState(0);
  const client = useQueryClient();
  const navigate = useNavigate();
  const profile = result.data?.profile;
  const stats = result.data?.stats;
  const isOwner = ready && !!user && profile?.id === user.id;
  const published = useQuery({
    ...profileThesesQuery(profile?.id ?? "", page),
    enabled: !!profile && (!isOwner || tab === "published"),
  });
  const saved = useQuery({
    ...savedThesesQuery(user?.id ?? "", page),
    enabled: !!profile && isOwner && tab === "saved",
  });
  // Never render cached private data if the session no longer owns this profile.
  const active = isOwner && tab === "saved" ? saved : published;
  if (result.isPending)
    return (
      <SiteLayout>
        <div className="container-wide profile-empty" aria-busy="true">
          Loading profile…
        </div>
      </SiteLayout>
    );
  if (result.isError)
    return (
      <SiteLayout>
        <div className="container-wide profile-empty" role="alert">
          <h1>COULDN’T LOAD THIS PROFILE.</h1>
          <p>Please try again.</p>
          <Button onClick={() => void result.refetch()}>Try again</Button>
        </div>
      </SiteLayout>
    );
  if (!profile || !stats)
    return (
      <SiteLayout>
        <div className="container-wide profile-empty">
          <span className="eyebrow">404</span>
          <h1>PROFILE NOT FOUND.</h1>
          <p>This username does not have a public profile.</p>
          <Button asChild>
            <Link to="/explore">Explore theses</Link>
          </Button>
        </div>
      </SiteLayout>
    );
  return (
    <SiteLayout>
      <section className="profile-hero">
        <div className="container-wide">
          <div className="profile-topline">
            <span className="eyebrow">THE PUBLIC RECORD</span>
            <div className="profile-share-actions">
              <ProfileShare
                key={`${profile.username}:${profile.avatar_url}:${profile.bio}`}
                profile={profile}
              />
              {isOwner && (
                <Button variant="outline" onClick={() => setEditing(!editing)}>
                  {editing ? "Close editor" : "Edit profile"}
                </Button>
              )}
            </div>
          </div>
          {isOwner && <ReviewerQueueLink userId={profile.id} />}
          <div className="profile-identity">
            <Avatar name={profile.display_name} src={profile.avatar_url} size="large" />
            <div>
              <h1>
                {profile.display_name}
                <span className="punctuation">.</span>
              </h1>
              <p>@{profile.username}</p>
              <p className="profile-joined">
                Joined <time dateTime={profile.created_at}>{formatDate(profile.created_at)}</time>
              </p>
            </div>
          </div>
          <ProfileFollows key={profile.id} userId={profile.id} />
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          <div className="profile-metrics" aria-label="Thesis statistics">
            <div>
              <strong>{stats.published}</strong>
              <span>PUBLISHED</span>
            </div>
            <div>
              <strong>{stats.open}</strong>
              <span>OPEN</span>
            </div>
            <div>
              <strong>{stats.resolved}</strong>
              <span>RESOLVED</span>
            </div>
            <div>
              <strong>{stats.accuracy === null ? "—" : `${stats.accuracy}%`}</strong>
              <span>ACCURACY</span>
            </div>
          </div>
          <p className="profile-caption">
            {stats.eligible
              ? `${stats.correct} correct out of ${stats.eligible} eligible resolved predictions.`
              : "No eligible resolved predictions yet."}{" "}
            Accuracy counts verified correct or incorrect outcomes with a numeric target, a defined
            deadline and measurable original invalidation criteria. Samples, void outcomes,
            ambiguous criteria and unverified resolutions are excluded.
            {stats.expired > 0 &&
              ` ${stats.expired} unresolved ${stats.expired === 1 ? "thesis has" : "theses have"} expired.`}
          </p>
          {isOwner && editing && (
            <ProfileEditor
              key={profile.id + profile.username}
              profile={profile}
              onCancel={() => setEditing(false)}
              onSaved={async (nextUsername) => {
                setEditing(false);
                await refreshThesisData(client);
                await navigate({
                  to: "/profile/$username",
                  params: { username: nextUsername },
                  replace: true,
                });
              }}
            />
          )}
        </div>
      </section>
      {isOwner && (
        <div className="container-wide profile-tabs" role="group" aria-label="Profile feeds">
          <Button
            variant={tab === "published" ? "default" : "outline"}
            aria-pressed={tab === "published"}
            onClick={() => {
              setTab("published");
              setPage(0);
            }}
          >
            Published theses
          </Button>
          <Button
            variant={tab === "saved" ? "default" : "outline"}
            aria-pressed={tab === "saved"}
            onClick={() => {
              setTab("saved");
              setPage(0);
            }}
          >
            Saved theses · Private
          </Button>
        </div>
      )}
      {active.isPending ? (
        <div className="container-wide profile-empty" aria-busy="true">
          Loading theses…
        </div>
      ) : active.isError ? (
        <div className="container-wide profile-empty" role="alert">
          <p>Could not load this feed.</p>
          <Button onClick={() => void active.refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          <Feed
            theses={active.data?.theses ?? []}
            title={isOwner && tab === "saved" ? "SAVED FOR LATER." : "IDEAS ON RECORD."}
            kicker={
              isOwner && tab === "saved"
                ? "ONLY YOU CAN SEE THIS LIST"
                : `PUBLISHED BY @${profile.username}`
            }
            empty={
              isOwner && tab === "saved"
                ? "No saved theses yet. Open a thesis and select Save thesis."
                : "No published theses yet."
            }
          />
          {(page > 0 || active.data?.hasMore) && (
            <nav className="container-wide profile-pagination" aria-label="Thesis pages">
              <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span>Page {page + 1}</span>
              <Button
                variant="outline"
                disabled={!active.data?.hasMore}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
      {isOwner && local.length > 0 && (
        <>
          <p className="container-wide quiet-copy">
            These demos remain only in this browser and are separate from your public record.
          </p>
          <Feed theses={local} title="LOCAL DEMOS." kicker="SAVED IN THIS BROWSER" />
        </>
      )}
    </SiteLayout>
  );
}
