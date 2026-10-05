import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/hooks/use-session";
import { getDraft } from "@/lib/research.functions";
import { Create } from "./create";
import { SiteLayout } from "@/components/thesis-ui";
import { Button } from "@/components/ui/button";
export const Route = createFileRoute("/drafts/$id")({
  head: () => ({
    meta: [{ title: "Private draft — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: DraftRoute,
});
function DraftRoute() {
  const { id } = Route.useParams();
  const { ready, user, error } = useSession();
  const query = useQuery({
    queryKey: ["research-draft", id, user?.id],
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    enabled: ready && !!user && !error,
    queryFn: () => getDraft({ data: { id } }),
  });
  if (!ready)
    return (
      <SiteLayout>
        <div className="container-narrow profile-empty" aria-busy="true">
          Loading session…
        </div>
      </SiteLayout>
    );
  if (!user || error)
    return (
      <SiteLayout>
        <div className="container-narrow profile-empty">
          <p>{error || "Sign in to open your private draft."}</p>
          <Button asChild>
            <Link to="/auth" search={{ next: `/drafts/${id}` }}>
              Sign in
            </Link>
          </Button>
        </div>
      </SiteLayout>
    );
  if (query.isPending)
    return (
      <SiteLayout>
        <div className="container-narrow profile-empty" aria-busy="true">
          Loading private draft…
        </div>
      </SiteLayout>
    );
  if (query.isError || !query.data)
    return (
      <SiteLayout>
        <div className="container-narrow profile-empty">
          <p>{query.isError ? "Could not load this draft." : "Draft not found in your account."}</p>
          {query.isError && <Button onClick={() => void query.refetch()}>Try again</Button>}
          <Button asChild>
            <Link to="/profile">Your research dashboard</Link>
          </Button>
        </div>
      </SiteLayout>
    );
  return <Create key={`${user.id}:${id}`} initialDraft={query.data} />;
}
