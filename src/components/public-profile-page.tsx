import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Eye, FileText, Lock, Pin, ThumbsUp, Banknote } from "lucide-react";
import { Button } from "./ui/button";
import { Avatar, Feed, SiteLayout } from "./thesis-ui";
import { ProfileTip } from "./thesis-tip";
import { TipsDashboard } from "./tips-dashboard";
import { TipEarningsMetric } from "./earnings-page";
import { ProfileShare } from "./profile-share";
import { ProfileFollows } from "./profile-follows";
import { ProfileEditor } from "./profile-editor";
import { ReviewerQueueLink } from "./reviewer-queue-link";
import { ResearchCard } from "./research-card";
import { ResearchActivity } from "./research-activity";
import { ResearchCollections } from "./research-collections";
import { ResearchDrafts } from "./research-drafts";
import { useSession } from "@/hooks/use-session";
import { publicProfileQuery, profileThesesQuery, savedThesesQuery } from "@/lib/profile.functions";
import { likedQuery, portfolioQuery, setFeatured } from "@/lib/research.functions";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { type Thesis, formatDate } from "@/lib/theses";
type Tab = "published" | "drafts" | "saved" | "liked" | "collections" | "activity" | "tips";
export function PublicProfilePage({
  username,
  local = [],
}: {
  username: string;
  local?: Thesis[];
}) {
  const { user, ready } = useSession();
  const result = useQuery(publicProfileQuery(username));
  const [editing, setEditing] = useState(false),
    [tab, setTab] = useState<Tab>("published"),
    [page, setPage] = useState(0);
  const [pinBusy, setPinBusy] = useState(false),
    [pinError, setPinError] = useState("");
  const client = useQueryClient(),
    navigate = useNavigate();
  const profile = result.data?.profile,
    stats = result.data?.stats;
  const isOwner = ready && !!user && profile?.id === user.id;
  // Public rendering never reads a previously selected private tab after sign-out/account switching.
  const activeTab: Tab =
    !isOwner && ["drafts", "saved", "liked", "tips"].includes(tab) ? "published" : tab;
  const portfolio = useQuery({ ...portfolioQuery(profile?.id ?? ""), enabled: !!profile });
  const published = useQuery({
    ...profileThesesQuery(profile?.id ?? "", page),
    enabled: !!profile && activeTab === "published",
  });
  const saved = useQuery({
    ...savedThesesQuery(user?.id ?? "", page),
    enabled: !!profile && isOwner && activeTab === "saved",
  });
  const liked = useQuery({
    ...likedQuery(user?.id ?? "", page),
    enabled: !!profile && isOwner && activeTab === "liked",
  });
  const active =
    activeTab === "saved" && isOwner ? saved : activeTab === "liked" && isOwner ? liked : published;
  const choose = (next: Tab) => {
    setTab(next);
    setPage(0);
  };
  const feature = async (thesisId: string | null) => {
    if (!isOwner || pinBusy) return;
    setPinBusy(true);
    setPinError("");
    try {
      await setFeatured({ data: { thesisId } });
      await client.invalidateQueries({ queryKey: ["research-portfolio", profile?.id] });
    } catch (e) {
      setPinError(e instanceof Error ? e.message : "Could not change your featured thesis.");
    } finally {
      setPinBusy(false);
    }
  };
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
  const summary = portfolio.data;
  const featured = summary?.featured;
  const tabs: { id: Tab; label: string; private?: boolean }[] = isOwner
    ? [
        { id: "published", label: "Published" },
        { id: "tips", label: "Tips · Private", private: true },
        { id: "drafts", label: "Drafts · Private", private: true },
        { id: "saved", label: "Saved theses · Private", private: true },
        { id: "liked", label: "Liked · Private", private: true },
        { id: "collections", label: "Collections" },
        { id: "activity", label: "Activity" },
      ]
    : [
        { id: "published", label: "Theses" },
        { id: "collections", label: "Collections" },
        { id: "activity", label: "Activity" },
      ];
  return (
    <SiteLayout>
      <section className="profile-hero research-profile-header">
        <div className="container-wide">
          <div className="profile-topline">
            <span className="eyebrow">
              {isOwner ? "YOUR RESEARCH DASHBOARD" : "PUBLIC RESEARCH PORTFOLIO"}
            </span>
            <div className="profile-share-actions">
              <ProfileShare
                key={`${profile.username}:${profile.avatar_url}:${profile.bio}`}
                profile={profile}
              />
              {!isOwner && <ProfileTip profile={profile} />}
              {isOwner && (
                <Button variant="outline" asChild>
                  <Link to="/wallet">Wallet</Link>
                </Button>
              )}
              {isOwner && (
                <Button variant="outline" onClick={() => setEditing(!editing)}>
                  {editing ? "Close editor" : "Edit profile"}
                </Button>
              )}
            </div>
          </div>
          <div className="profile-identity">
            <Avatar name={profile.display_name} src={profile.avatar_url} size="large" />
            <div>
              <h1>@{profile.username}</h1>
              <p className="research-display-name">{profile.display_name}</p>
              {profile.research_label && <p className="research-label">{profile.research_label}</p>}
              {profile.bio && <p className="profile-bio">{profile.bio}</p>}
              <p className="profile-joined">
                Joined <time dateTime={profile.created_at}>{formatDate(profile.created_at)}</time>
              </p>
            </div>
          </div>
          <ProfileFollows key={profile.id} userId={profile.id} />
          {isOwner && <ReviewerQueueLink userId={profile.id} />}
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
      <div className="container-wide research-dashboard">
        {isOwner && (
          <section className="research-overview" aria-label="Research overview">
            <h2>OVERVIEW</h2>
            <div className="research-metric-grid">
              <div>
                <FileText size={20} />
                <span>Published</span>
                <strong>{stats.published}</strong>
              </div>
              <div>
                <Eye size={20} />
                <span>Thesis views</span>
                <strong>{summary ? summary.views.toLocaleString("en-US") : "Unavailable"}</strong>
              </div>
              <div>
                <ThumbsUp size={20} />
                <span>Agrees</span>
                <strong>{summary ? summary.agrees.toLocaleString("en-US") : "Unavailable"}</strong>
                <small>Positive votes</small>
              </div>
              <div>
                <Banknote size={20} />
                <span>Earnings</span>
                <TipEarningsMetric userId={user!.id} />
                <Link className="research-metric-action inline-link" to="/earnings">
                  View earnings
                </Link>
                <small>Confirmed USDC tips</small>
              </div>
            </div>
            <p className="quiet-copy">
              Thesis views sum unique viewer IDs for each published thesis; they are not profile
              visits or unique people across your entire portfolio.
            </p>
          </section>
        )}
        {portfolio.isError && (
          <div className="research-notice" role="alert">
            <p>Could not load portfolio engagement or featured research.</p>
            <Button variant="outline" onClick={() => void portfolio.refetch()}>
              Try again
            </Button>
          </div>
        )}
        <section className="research-credibility" aria-label="Prediction record">
          <div>
            <strong>{stats.open}</strong> Open
          </div>
          <div>
            <strong>{stats.resolved}</strong> Resolved
          </div>
          <div>
            <strong>{stats.accuracy === null ? "—" : `${stats.accuracy}%`}</strong> Accuracy
          </div>
          <div>
            <strong>{stats.eligible}</strong> Eligible predictions
          </div>
          {stats.expired > 0 && (
            <div>
              <strong>{stats.expired}</strong> Expired, unresolved
            </div>
          )}
        </section>
        <p className="profile-caption">
          {stats.eligible
            ? `${stats.correct} correct out of ${stats.eligible} eligible resolved predictions.`
            : "No eligible resolved predictions yet."}
        </p>
        <details className="research-methodology">
          <summary>How accuracy is calculated</summary>
          <p>
            Accuracy counts verified correct or incorrect outcomes with a numeric target, a defined
            deadline and measurable original invalidation criteria. Samples, void outcomes,
            ambiguous criteria and unverified resolutions are excluded.
          </p>
        </details>
        {pinError && (
          <p role="alert" className="research-notice">
            {pinError}
          </p>
        )}
        <div
          className={`research-workspace ${activeTab === "activity" ? "research-workspace-full" : ""}`}
        >
          <div className="research-main">
            {featured && (
              <ResearchCard
                thesis={featured}
                featured
                controls={
                  isOwner && (
                    <>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          choose("published");
                          document
                            .getElementById("profile-research")
                            ?.scrollIntoView({ behavior: "smooth" });
                        }}
                      >
                        Change featured
                      </Button>
                      <Button variant="ghost" disabled={pinBusy} onClick={() => void feature(null)}>
                        Remove featured
                      </Button>
                    </>
                  )
                }
              />
            )}
            {!featured && isOwner && portfolio.isSuccess && (
              <div className="research-feature-empty">
                <Pin size={18} />
                <p>Feature one published thesis to introduce your research.</p>
                <Button variant="outline" onClick={() => choose("published")}>
                  Choose from published research
                </Button>
              </div>
            )}
            <section id="profile-research" className="research-library">
              <h2>{isOwner ? "MY RESEARCH" : "EXPLORE THE RESEARCH"}</h2>
              <nav className="research-tabs" aria-label="Research sections">
                {tabs.map((item) => (
                  <Button
                    key={item.id}
                    variant="ghost"
                    aria-pressed={activeTab === item.id}
                    onClick={() => choose(item.id)}
                  >
                    {item.label}
                    {item.private && <Lock size={12} aria-hidden="true" />}
                  </Button>
                ))}
              </nav>
              {activeTab === "tips" && isOwner ? (
                <TipsDashboard key={user!.id} userId={user!.id} />
              ) : activeTab === "drafts" && isOwner ? (
                <ResearchDrafts key={user!.id} userId={user!.id} />
              ) : activeTab === "collections" ? (
                <ResearchCollections
                  key={`${profile.id}:${isOwner}`}
                  userId={profile.id}
                  owner={isOwner}
                />
              ) : activeTab === "activity" ? (
                <ResearchActivity
                  key={`${profile.id}:${isOwner}:full`}
                  userId={profile.id}
                  owner={isOwner}
                />
              ) : (
                <>
                  {activeTab === "liked" && isOwner && (
                    <p className="quiet-copy">
                      Private research you currently agree with. THESIS uses agree votes as positive
                      reactions.
                    </p>
                  )}
                  {activeTab === "saved" && isOwner && (
                    <p className="quiet-copy">ONLY YOU CAN SEE THIS LIST</p>
                  )}
                  {active.isPending ? (
                    <p className="profile-empty" aria-busy="true">
                      Loading research…
                    </p>
                  ) : active.isError ? (
                    <div role="alert" className="profile-empty">
                      <p>Could not load this feed.</p>
                      <Button onClick={() => void active.refetch()}>Try again</Button>
                    </div>
                  ) : !active.data?.theses.length ? (
                    <p className="profile-empty">
                      {activeTab === "saved"
                        ? "No saved theses yet. Open a thesis and select Save thesis."
                        : activeTab === "liked"
                          ? "No liked research yet. Agree with a thesis to add it here."
                          : "No published theses yet."}
                    </p>
                  ) : (
                    <div className="research-list">
                      {active.data.theses.map((thesis) => (
                        <ResearchCard
                          key={thesis.id}
                          thesis={thesis}
                          controls={
                            isOwner &&
                            activeTab === "published" &&
                            thesis.uuid && (
                              <Button
                                variant="ghost"
                                disabled={pinBusy || featured?.uuid === thesis.uuid}
                                onClick={() => void feature(thesis.uuid!)}
                              >
                                <Pin size={14} />
                                {featured?.uuid === thesis.uuid ? "Featured" : "Feature thesis"}
                              </Button>
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                  {(page > 0 || active.data?.hasMore) && (
                    <nav className="research-pagination" aria-label="Thesis pages">
                      <Button
                        variant="outline"
                        disabled={page === 0}
                        onClick={() => setPage(page - 1)}
                      >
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
            </section>
          </div>
          {activeTab !== "activity" && (
            <aside>
              <ResearchActivity
                key={`${profile.id}:${isOwner}:compact`}
                userId={profile.id}
                owner={isOwner}
                compact
                onExpand={() => choose("activity")}
              />
              {isOwner && (
                <p className="research-private-note">
                  <Lock size={14} /> Drafts, saved theses and liked research are private.
                  Collections appear publicly only when you enable sharing.
                </p>
              )}
            </aside>
          )}
        </div>
      </div>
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
