import { useMemo, type CSSProperties } from "react";
import { useTheme } from "./theme-provider";
import {
  resolveShareCardTheme,
  shareCardPalettes,
  shareCardContourPath,
} from "@/lib/share-card-theme";
import { BrandMark } from "./brand-mark";
import { formatDate, type Thesis } from "@/lib/theses";
import { qrSvgPath, thesisCardQr } from "@/lib/thesis-share-card";

export function ThesisShareCard({ thesis, url }: { thesis: Thesis; url: string }) {
  const { preference, resolved } = useTheme();
  const theme = resolveShareCardTheme(preference, resolved);
  const palette = shareCardPalettes[theme];
  const result = useMemo(() => {
    try {
      return { qr: thesisCardQr(thesis, url), error: false };
    } catch {
      return { qr: null, error: true };
    }
  }, [thesis, url]);
  return (
    <div
      className="social-card-preview social-card-with-qr thesis-themed-card"
      data-card-theme={theme}
      style={
        {
          "--share-card-background": palette.background,
          "--share-card-foreground": palette.foreground,
          "--share-card-muted": palette.muted,
          "--share-card-accent": palette.accent,
          "--share-card-line": palette.line,
        } as CSSProperties
      }
    >
      <div className="social-card-brand">
        <BrandMark />
        <span>THESIS.</span>
      </div>
      <div className="social-card-copy">
        <span>
          {thesis.ticker} / {thesis.position.toUpperCase()}
        </span>
        <strong>{thesis.headline}</strong>
      </div>
      <div className="social-card-footer">
        <div className="social-card-credit">
          <strong>THESIS by @{thesis.profileHandle ?? thesis.handle}</strong>
          <small>
            {formatDate(thesis.date)} · {thesis.conviction}/10
          </small>
        </div>
        {result.qr ? (
          <a className="social-card-qr" href={url} aria-label="Read the full thesis">
            <svg
              role="img"
              aria-label="QR code to this thesis"
              viewBox={`0 0 ${result.qr.size + 8} ${result.qr.size + 8}`}
              shapeRendering="crispEdges"
            >
              <rect width="100%" height="100%" fill="#fff" />
              <path d={qrSvgPath(result.qr)} fill="#000" />
            </svg>
            <span>Scan to read the full thesis</span>
          </a>
        ) : (
          <small role={result.error ? "alert" : "status"}>
            {thesis.local
              ? "Local demo · no public link"
              : result.error
                ? "QR unavailable. Copy the thesis link instead."
                : "Preparing QR code…"}
          </small>
        )}
      </div>
      <svg
        className="thesis-card-contours"
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 1200 630"
        preserveAspectRatio="none"
      >
        <path d={shareCardContourPath()} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
