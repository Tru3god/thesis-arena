import { PublishedThesisCard } from "./published-thesis-card";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, MessageCircle, Pin, ThumbsUp } from "lucide-react";
import type { ReactNode } from "react";
import { type Thesis, formatDate, thesisRouteId } from "@/lib/theses";
import { ThesisTokenLink } from "./thesis-token-link";
import { ThesisViewCount } from "./thesis-view-count";
import { SaveThesisButton } from "./save-thesis-button";
export function ResearchCard({
  thesis,
  featured = false,
  compact = false,
  controls,
}: {
  thesis: Thesis;
  featured?: boolean;
  compact?: boolean;
  controls?: ReactNode;
}) {
  if (compact)
    return (
      <div className={featured ? "published-featured" : undefined}>
        {featured && (
          <span className="eyebrow">
            <Pin size={14} aria-hidden="true" /> FEATURED THESIS
          </span>
        )}
        <PublishedThesisCard thesis={thesis} />
      </div>
    );
  return (
    <article className={`research-card ${featured ? "research-featured" : ""}`}>
      <div className="research-token-art" aria-hidden="true">
        {thesis.ticker}
      </div>
      <div className="research-card-copy">
        {featured && (
          <span className="eyebrow">
            <Pin size={14} /> FEATURED THESIS
          </span>
        )}
        <Link to="/thesis/$id" params={{ id: thesisRouteId(thesis) }} className="research-title">
          <h3>{thesis.headline}</h3>
          <ArrowUpRight size={20} />
        </Link>
        <p className="research-summary">{thesis.reasoning}</p>
        <div className="research-tags">
          <ThesisTokenLink thesis={thesis} className="ticker-tag">
            {thesis.asset} / {thesis.ticker}
          </ThesisTokenLink>
          <span>{thesis.position}</span>
          <span>{thesis.status}</span>
          <span>
            {thesis.accessType === "premium"
              ? "Premium Thesis"
              : thesis.accessType === "super"
                ? "Super Thesis"
                : "Free Thesis"}
          </span>
        </div>
        <div className="research-engagement">
          <time dateTime={thesis.date}>{formatDate(thesis.date)}</time>
          <ThesisViewCount thesis={thesis} />
          <span>
            <ThumbsUp size={14} /> {thesis.votes.agree.toLocaleString("en-US")} agrees
          </span>
          <span>
            <MessageCircle size={14} /> {thesis.commentCount ?? thesis.comments.length} comments
          </span>
        </div>
        <div className="research-card-actions">
          {thesis.uuid && !thesis.local && !thesis.demo && (
            <SaveThesisButton thesisId={thesis.uuid} slug={thesis.id} />
          )}{" "}
          {controls}
        </div>
      </div>
    </article>
  );
}
