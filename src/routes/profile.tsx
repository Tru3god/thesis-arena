import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, Feed, SiteLayout } from "@/components/thesis-ui";
import { readLocalTheses, type Thesis } from "@/lib/theses";
import { myThesesQuery } from "@/lib/thesis-db.functions";
import { useSession } from "@/hooks/use-session";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [
      { title: "Your profile — THESIS" },
      { name: "description", content: "Your published ideas and thesis record on THESIS." },
      { property: "og:title", content: "Your profile — THESIS" },
      { property: "og:type", content: "profile" },
    ],
  }),
  component: Profile,
});

function Profile() {
  const { user, profile, ready, error, retry } = useSession();
  const published = useQuery({
    ...myThesesQuery(user?.id ?? ""),
    enabled: ready && !!user && !!profile && !error,
  });
  const [local, setLocal] = useState<Thesis[]>([]);
  useEffect(() => setLocal(readLocalTheses()), []);
  const personal = published.data ?? [];
  return (
    <SiteLayout>
      <section className="profile-hero">
        <div className="container-wide">
          <span className="eyebrow">YOUR RECORD</span>
          {!ready ? (
            <p className="quiet-copy">Loading your profile…</p>
          ) : error ? (
            <div role="alert">
              <p>{error}</p>
              <Button onClick={retry}>Try again</Button>
            </div>
          ) : !user || !profile ? (
            <>
              <h1>YOUR THESIS.</h1>
              <p className="quiet-copy">
                Sign in and complete your profile to see your published record.
              </p>
              <Button asChild>
                <Link to="/auth" search={{ next: "/profile" }}>
                  {user ? "Complete profile" : "Sign in"}
                </Link>
              </Button>
            </>
          ) : (
            <>
              <div className="profile-identity">
                <Avatar name={profile.display_name} size="large" />
                <div>
                  <h1>
                    {profile.display_name}
                    <span className="punctuation">.</span>
                  </h1>
                  <p>@{profile.username} · Your ideas, in your own words.</p>
                </div>
              </div>
              {published.isPending ? (
                <p className="quiet-copy">Loading your theses…</p>
              ) : published.isError ? (
                <div role="alert">
                  <p>Could not load your published record.</p>
                  <Button onClick={() => void published.refetch()}>Try again</Button>
                </div>
              ) : (
                <>
                  <div className="profile-metrics">
                    <div>
                      <strong>{personal.length}</strong>
                      <span>PUBLISHED</span>
                    </div>
                    <div>
                      <strong>
                        {
                          personal.filter((t) => t.status === "Open" || t.status === "Updated")
                            .length
                        }
                      </strong>
                      <span>OPEN</span>
                    </div>
                    <div>
                      <strong>{personal.filter((t) => t.status === "Resolved").length}</strong>
                      <span>RESOLVED</span>
                    </div>
                    <div>
                      <strong>—</strong>
                      <span>ACCURACY*</span>
                    </div>
                  </div>
                  <p className="profile-caption">
                    *Accuracy will use verified resolutions with defined criteria. Followers and
                    badges will appear when those features are available.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </section>
      {user &&
        profile &&
        published.isSuccess &&
        (personal.length ? (
          <Feed theses={personal} title="YOUR IDEAS." kicker="YOUR PUBLISHED THESES" />
        ) : (
          <section className="profile-empty container-wide">
            <h2>
              EVERYTHING STARTS
              <br />
              WITH AN IDEA.
            </h2>
            <Button asChild size="lg">
              <Link to="/create">
                MAKE YOUR FIRST THESIS <ArrowUpRight />
              </Link>
            </Button>
          </section>
        ))}
      {local.length > 0 && (
        <>
          <p className="container-wide quiet-copy">
            These demos remain only in this browser and are separate from your account. They are not
            public publications.
          </p>
          <Feed theses={local} title="LOCAL DEMOS." kicker="SAVED IN THIS BROWSER" />
        </>
      )}
    </SiteLayout>
  );
}
