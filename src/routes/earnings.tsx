import { createFileRoute } from "@tanstack/react-router";
import { EarningsPage } from "@/components/earnings-page";
export const Route = createFileRoute("/earnings")({
  head: () => ({
    meta: [{ title: "Your earnings — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: EarningsPage,
});
