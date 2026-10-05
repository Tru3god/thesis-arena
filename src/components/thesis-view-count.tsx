import { Eye } from "lucide-react";
import type { Thesis } from "@/lib/theses";
import { isPublicThesis } from "@/lib/thesis-views";
export function ThesisViewCount({ thesis }: { thesis: Thesis }) {
  if (!isPublicThesis(thesis)) return null;
  const count = thesis.viewCount;
  return (
    <span
      title="Unique viewer IDs. Repeat opens with the same ID count once."
      aria-label={
        count == null
          ? "View count unavailable"
          : `${count.toLocaleString("en-US")} ${count === 1 ? "view" : "views"}`
      }
    >
      <Eye size={15} aria-hidden="true" />{" "}
      {count == null
        ? "Views unavailable"
        : `${count.toLocaleString("en-US")} ${count === 1 ? "view" : "views"}`}
    </span>
  );
}
