import type { ReactNode } from "react";

/** Shared decorative treatment; page headings and controls remain supplied by each page. */
export function PageHero({
  children,
  className = "",
  as: Tag = "section",
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "header";
}) {
  return (
    <Tag className={`page-hero themed-page-surface ${className}`}>
      <svg
        className="page-hero-art"
        viewBox="0 0 720 300"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M40 320C80 40 330 110 750-30M160 330C220 100 430 170 760 30M280 340C340 170 530 215 760 100M410 350C450 240 600 270 780 170" />
        <circle cx="364" cy="87" r="2" />
        <circle cx="536" cy="115" r="2" />
      </svg>
      <div className="page-hero-copy">{children}</div>
    </Tag>
  );
}
