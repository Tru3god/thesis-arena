import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { type Thesis, thesisRouteId } from "@/lib/theses";

/** Published records lead with the call; reading and payment actions live on the thesis. */
export function PublishedThesisCard({ thesis }: { thesis: Thesis }) {
  return (
    <article className="published-thesis-card">
      <h3>
        <Link to="/thesis/$id" params={{ id: thesisRouteId(thesis) }}>
          {thesis.headline}
        </Link>
      </h3>
      <div className="published-record-footer">
        <div className="published-record-facts">
          <span
            className={`record-direction ${thesis.position === "Bullish" ? "record-bullish" : "record-bearish"}`}
          >
            {thesis.position}
          </span>
          <span className="record-status">{thesis.status}</span>
          <span className="record-conviction">
            Conviction <strong>{thesis.conviction}/10</strong>
          </span>
          {(thesis.local || thesis.demo) && (
            <span className="record-status">{thesis.local ? "Local demo" : "Sample"}</span>
          )}
        </div>
        <Link to="/thesis/$id" params={{ id: thesisRouteId(thesis) }} className="record-read-link">
          Read thesis <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
