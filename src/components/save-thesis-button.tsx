import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";

export function SaveThesisButton({ thesisId, slug }: { thesisId: string; slug: string }) {
  const { user, ready, profile } = useSession();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saved = useQuery({
    queryKey: ["saved-thesis", user?.id, thesisId],
    enabled: ready && !!user,
    gcTime: 0,
    refetchInterval: 30_000,
    queryFn: async () => {
      const result = await supabase
        .from("saved_theses")
        .select("id")
        .eq("user_id", user!.id)
        .eq("thesis_id", thesisId)
        .maybeSingle();
      if (result.error) throw new Error("Could not load your saved status.");
      return !!result.data;
    },
  });
  async function toggle() {
    if (!user || !profile || busy || !saved.isSuccess) return;
    setBusy(true);
    setError("");
    try {
      const result = saved.data
        ? await supabase
            .from("saved_theses")
            .delete()
            .eq("user_id", user.id)
            .eq("thesis_id", thesisId)
        : await supabase
            .from("saved_theses")
            .upsert(
              { user_id: user.id, thesis_id: thesisId },
              { onConflict: "user_id,thesis_id", ignoreDuplicates: true },
            );
      if (result.error) throw result.error;
      await Promise.all([
        client.invalidateQueries({ queryKey: ["saved-thesis", user.id] }),
        client.invalidateQueries({ queryKey: ["saved-theses", user.id] }),
        client.invalidateQueries({ queryKey: ["research-activity", user.id, true] }),
      ]);
    } catch {
      setError("Could not save this change. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  if (!ready) return null;
  if (!user || !profile)
    return (
      <Button asChild variant="outline">
        <Link to="/auth" search={{ next: `/thesis/${slug}` }}>
          <Bookmark size={16} /> Sign in to save
        </Link>
      </Button>
    );
  return (
    <div className="save-thesis-control">
      <Button
        variant="outline"
        onClick={toggle}
        disabled={busy || !saved.isSuccess}
        aria-pressed={saved.data === true}
      >
        {saved.data ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
        {busy ? "Saving…" : saved.data ? "Saved thesis" : "Save thesis"}
      </Button>
      {(error || saved.isError) && (
        <p role="alert">
          {error || "Could not load your saved status."}{" "}
          {saved.isError && <button onClick={() => void saved.refetch()}>Retry</button>}
        </p>
      )}
    </div>
  );
}
