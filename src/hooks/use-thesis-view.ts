import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "./use-session";
import { supabase } from "@/integrations/supabase/client";
import { browserViewerId, isPublicThesis } from "@/lib/thesis-views";
import type { Thesis } from "@/lib/theses";
import type { ThesisDetail } from "@/lib/thesis-db.functions";

/** Mounted only by successfully rendered detail pages, never feed cards or prefetch. */
export function useThesisView(thesis: Thesis, routeId: string) {
  const { user, ready, error } = useSession();
  const client = useQueryClient();
  const userId = user?.id;
  const uuid = thesis.uuid;
  const eligible = isPublicThesis(thesis);
  useEffect(() => {
    if (!ready || (!userId && error) || !eligible) return;
    let active = true;
    const record = async () => {
      try {
        // Server derives signed-in identity from JWT; never accepts another account ID.
        const result = await supabase.rpc("record_thesis_view", {
          _thesis_id: uuid!,
          ...(userId ? {} : { _viewer_id: browserViewerId() }),
        });
        if (!active || result.error || result.data === null) return;
        const viewCount = Number(result.data);
        if (!Number.isSafeInteger(viewCount) || viewCount < 0) return;
        client.setQueryData<ThesisDetail | null>(["thesis", routeId], (current) =>
          current && current.thesis.uuid === uuid
            ? { ...current, thesis: { ...current.thesis, viewCount } }
            : current,
        );
        // Existing feed refresh also picks up views recorded by other visitors.
        await client.invalidateQueries({
          predicate: (query) =>
            [
              "theses",
              "my-theses",
              "profile-theses",
              "discovery",
              "saved-theses",
              "token-theses",
              "research-portfolio",
            ].includes(String(query.queryKey[0])),
        });
      } catch {
        /* Analytics failures never block reading or other engagement. */
      }
    };
    void record();
    return () => {
      active = false;
    };
  }, [ready, userId, error, uuid, eligible, routeId, client]);
}
