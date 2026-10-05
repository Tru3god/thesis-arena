import { createFileRoute } from "@tanstack/react-router";
import { PublicProfilePage } from "@/components/public-profile-page";

export const Route = createFileRoute("/profile_/$username")({
  head: ({ params }) => ({
    meta: [
      { title: `@${params.username} — THESIS` },
      {
        name: "description",
        content: "Published ideas, predictions and the public record on THESIS.",
      },
      { property: "og:type", content: "profile" },
    ],
  }),
  component: PublicProfileRoute,
});
function PublicProfileRoute() {
  const { username } = Route.useParams();
  return <PublicProfilePage key={username} username={username} />;
}
