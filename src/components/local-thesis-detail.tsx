import { useEffect, useState } from "react";
import { readTheses, type Thesis } from "@/lib/theses";
import type { ThesisDetail } from "@/lib/thesis-db.functions";

export function useLocalDetail(routeId: string) {
  const [thesis, setThesis] = useState<Thesis | null>(null);
  const [ready, setReady] = useState(false);
  const id = routeId.replace(/^local-/, "");
  const reload = () => {
    setThesis(readTheses().find((item) => item.id === id) ?? null);
    setReady(true);
  };
  useEffect(() => {
    setThesis(readTheses().find((item) => item.id === id) ?? null);
    setReady(true);
  }, [id]);
  const data: ThesisDetail | null = thesis
    ? {
        thesis: { ...thesis, local: true },
        updates: thesis.updates.map((u, i) => ({ ...u, id: `update-${i}` })),
        comments: thesis.comments.map((c, i) => ({ ...c, id: `comment-${i}`, handle: "you" })),
        related: [],
      }
    : null;
  return { data, ready, reload };
}
