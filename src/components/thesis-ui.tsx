import { PublishedThesisCard } from "./published-thesis-card";
import { NotificationCenter } from "./notification-center";
import { ThesisViewCount } from "./thesis-view-count";
import { useSession } from "@/hooks/use-session";
import { Link, useLocation } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Compass,
  FlaskConical,
  ChartNoAxesCombined,
  Home,
  Menu,
  Plus,
  Trophy,
  UserRound,
  Wallet,
  X,
  MessageCircle,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type Thesis, formatDate, thesisRouteId } from "@/lib/theses";
import { SaveThesisButton } from "./save-thesis-button";
import { ThesisTokenLink } from "./thesis-token-link";
import { ThemeControl } from "./theme-provider";
import mascot from "@/assets/thesis-mascot.png";
import { BrandMark } from "./brand-mark";
import { ThesisTip } from "./thesis-tip";

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <Link
      to="/"
      className={`brand-word ${light ? "text-primary-foreground" : "text-foreground"}`}
      aria-label="THESIS home"
    >
      <BrandMark />
      <span>
        THESIS<span className="brand-period">.</span>
      </span>
    </Link>
  );
}
export function SiteHeader() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const links = [
    { to: "/", label: "Home", icon: Home },
    { to: "/tokens", label: "Tokens", icon: ChartNoAxesCombined },
    { to: "/explore", label: "Explore", icon: Compass },
    { to: "/research", label: "Research Hub", icon: FlaskConical },
    { to: "/leaderboard", label: "Leaderboard", icon: Trophy },
    { to: "/profile", label: "Profile", icon: UserRound },
    { to: "/wallet", label: "Wallet", icon: Wallet },
  ] as const;
  const { user, profile } = useSession();
  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Brand />
          <nav className="desktop-nav" aria-label="Main navigation">
            {links.map(({ to, label }) => (
              <Link
                key={to}
                to={to}
                className={`nav-link ${location.pathname === to ? "nav-active" : ""}`}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="header-actions">
            <div className="header-theme">
              <ThemeControl />
            </div>
            {user && <NotificationCenter key={user.id} />}
            <Link to="/auth" search={{ next: location.pathname }} className="nav-link">
              {user ? (profile ? "@" + profile.username : "Finish profile") : "Sign in"}
            </Link>
            <Button asChild className="header-create">
              <Link to="/create">
                <Plus size={16} /> Make a thesis
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="mobile-menu-button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              aria-controls="mobile-navigation"
              aria-label={open ? "Close menu" : "Open menu"}
            >
              {open ? <X /> : <Menu />}
            </Button>
          </div>
        </div>
      </header>
      {open && (
        <nav id="mobile-navigation" className="mobile-menu" aria-label="Mobile navigation">
          <div className="mobile-theme-control">
            <span>Appearance</span>
            <ThemeControl />
          </div>
          {links.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} onClick={() => setOpen(false)} className="mobile-menu-link">
              <Icon size={18} />
              {label}
              <ArrowUpRight size={16} />
            </Link>
          ))}
          <Link to="/create" onClick={() => setOpen(false)} className="mobile-menu-link">
            <Plus size={18} />
            Make a thesis
            <ArrowUpRight size={16} />
          </Link>
        </nav>
      )}
    </>
  );
}
export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container-wide footer-inner">
        <Brand />
        <span>HAVE A THESIS.</span>
        <span>Ideas are opinions, not financial advice.</span>
        <span>© THESIS 2026</span>
      </div>
    </footer>
  );
}
export function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main>{children}</main>
      <Footer />
    </>
  );
}
export function DemoNotice() {
  return (
    <div className="demo-notice">
      <span className="demo-dot" /> DEMO FEED{" "}
      <span className="demo-notice-extra">
        · Sample ideas for illustration, not real activity or performance.
      </span>
    </div>
  );
}
export function PositionBadge({ position }: { position: Thesis["position"] }) {
  return (
    <span className={`position-badge ${position === "Bullish" ? "bullish" : "bearish"}`}>
      {position === "Bullish" ? (
        <ArrowUpRight size={15} aria-hidden="true" />
      ) : (
        <ArrowDownRight size={15} aria-hidden="true" />
      )}
      {position}
    </span>
  );
}
export function Avatar({
  name,
  src,
  size = "normal",
}: {
  name: string;
  src?: string | null | undefined;
  size?: "normal" | "large";
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={`avatar avatar-${size}`} aria-label={name}>
      {src && src !== failed ? (
        <img
          src={src}
          alt={name}
          className="avatar-image"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      ) : (
        name
          .split(" ")
          .map((s) => s[0])
          .slice(0, 2)
          .join("")
      )}
    </span>
  );
}
export function AuthorIdentity({ thesis }: { thesis: Thesis }) {
  const identity = (
    <>
      <Avatar name={thesis.author} src={thesis.avatarUrl} />
      <div className="author-names">
        <strong>{thesis.author}</strong>
        <span>
          @{thesis.profileHandle ?? thesis.handle} · {formatDate(thesis.date)}
        </span>
      </div>
    </>
  );
  return thesis.profileHandle && thesis.authorId && !thesis.local ? (
    <Link
      to="/u/$username"
      params={{ username: thesis.profileHandle }}
      className="author-profile-link"
    >
      {identity}
    </Link>
  ) : (
    <div className="author-row">{identity}</div>
  );
}
export function ThesisCard({ thesis, index = 0 }: { thesis: Thesis; index?: number }) {
  return (
    <article className="thesis-card">
      <div className="card-top">
        <AuthorIdentity thesis={thesis} />
        <span className="card-index">{String(index + 1).padStart(2, "0")}</span>
      </div>
      <div className="card-tags">
        <ThesisTokenLink thesis={thesis} className="ticker-tag">
          {thesis.asset} / {thesis.ticker}
        </ThesisTokenLink>
        {thesis.local ? (
          <span className="status-tag">LOCAL DEMO</span>
        ) : thesis.demo ? (
          <span className="status-tag">SAMPLE</span>
        ) : null}
        <PositionBadge position={thesis.position} />
        <span className="status-tag">
          <span /> {thesis.status}
        </span>
      </div>
      <Link to="/thesis/$id" params={{ id: thesisRouteId(thesis) }} className="card-title-link">
        <h3>{thesis.headline}</h3>
        <ArrowUpRight className="card-title-arrow" size={23} />
      </Link>
      {thesis.accessType && thesis.accessType !== "free" && (
        <span className="status-tag">
          {thesis.accessType === "premium" ? "PREMIUM THESIS" : "SUPER THESIS"}
        </span>
      )}
      <p className="card-reasoning">{thesis.reasoning}</p>
      <div className="card-facts">
        <span>
          CONVICTION <strong>{thesis.conviction}/10</strong>
        </span>
        <span>
          HORIZON <strong>{thesis.horizon}</strong>
        </span>
      </div>
      {!thesis.local && !thesis.demo && thesis.uuid && (
        <SaveThesisButton thesisId={thesis.uuid} slug={thesis.id} />
      )}
      <ThesisTip thesis={thesis} />
      <div className="card-bottom">
        <div className="card-engagement">
          <ThesisViewCount thesis={thesis} />
          <span>
            <ThumbsUp size={15} /> {thesis.votes.agree}
          </span>
          <span>
            <ThumbsDown size={15} /> {thesis.votes.disagree}
          </span>
          <span>
            <MessageCircle size={15} /> {thesis.commentCount ?? thesis.comments.length}
          </span>
        </div>
        <Link to="/thesis/$id" params={{ id: thesisRouteId(thesis) }} className="read-link">
          Read thesis <ArrowRight size={16} />
        </Link>
      </div>
    </article>
  );
}
export function Feed({
  theses,
  title = "THE COMMUNITY FEED.",
  kicker = "THE LATEST THINKING",
  empty = "No theses match your search.",
  compact = false,
  embedded = false,
}: {
  theses: Thesis[];
  title?: string;
  kicker?: string;
  empty?: string;
  compact?: boolean;
  embedded?: boolean;
}) {
  return (
    <section
      className={`feed-section${embedded ? " feed-embedded" : ""}`}
      id={embedded ? undefined : "feed"}
    >
      <div className={embedded ? undefined : "container-wide"}>
        <div className="section-heading">
          <div>
            <span className="eyebrow">{kicker}</span>
            {!embedded && <h2>{title}</h2>}
          </div>
          {theses.some((t) => t.demo) && <DemoNotice />}
        </div>
        {theses.length ? (
          <div className={compact ? "published-record-list" : "feed-grid"}>
            {theses.map((thesis, i) =>
              compact ? (
                <PublishedThesisCard key={thesis.id} thesis={thesis} />
              ) : (
                <ThesisCard key={thesis.id} thesis={thesis} index={i} />
              ),
            )}
          </div>
        ) : (
          <p className="empty-state">{empty}</p>
        )}
      </div>
    </section>
  );
}
export function Mascot({ className = "" }: { className?: string }) {
  return (
    <img
      className={className}
      src={mascot}
      alt="THESIS's curious black mascot with a cream-colored brain"
      width={1024}
      height={1024}
    />
  );
}
