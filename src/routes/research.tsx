import { createFileRoute } from "@tanstack/react-router";
import { ResearchHub } from "@/components/research-hub";

export const Route = createFileRoute("/research")({
  head: () => ({
    meta: [
      { title: "Research Hub — THESIS" },
      {
        name: "description",
        content: "Prepare research commissions and multi-winner bounties on THESIS.",
      },
    ],
  }),
  component: ResearchHub,
});
