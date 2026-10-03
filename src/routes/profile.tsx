import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Feed, SiteLayout } from "@/components/thesis-ui";
import { PublicProfilePage } from "@/components/public-profile-page";
import { readLocalTheses, type Thesis } from "@/lib/theses";
import { useSession } from "@/hooks/use-session";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [{ title: "Your profile — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: Profile,
});
function Profile() {
  const { user, profile, ready, error, retry } = useSession();
  const [local, setLocal] = useState<Thesis[]>([]);
  useEffect(() => setLocal(readLocalTheses()), []);
  if (ready && user && profile && !error && profile.onboarding_completed !== false)
    return <PublicProfilePage key={profile.username} username={profile.username} local={local} />;
  return (
    <SiteLayout>
      <section className="profile-hero">
        <div className="container-wide">
          <span className="eyebrow">YOUR RECORD</span>
          {!ready ? (
            <p>Loading your profile…</p>
          ) : error ? (
            <div role="alert">
              <p>{error}</p>
              <Button onClick={retry}>Try again</Button>
            </div>
          ) : (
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
          )}
        </div>
      </section>
      {local.length > 0 && (
        <>
          <p className="container-wide quiet-copy">
            These demos remain only in this browser and are separate from your account.
          </p>
          <Feed theses={local} title="LOCAL DEMOS." kicker="SAVED IN THIS BROWSER" />
        </>
      )}
    </SiteLayout>
  );
}
