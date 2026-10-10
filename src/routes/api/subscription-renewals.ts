import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/subscription-renewals")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleRenewalJob } = await import("@/lib/renewals/worker.server");
        return handleRenewalJob(request);
      },
    },
  },
});
