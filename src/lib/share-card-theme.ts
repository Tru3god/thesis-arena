export type ShareCardTheme = "light" | "dark" | "explorer";

export function resolveShareCardTheme(
  preference: string,
  resolved: "light" | "dark",
): ShareCardTheme {
  return preference === "explorer" ? "explorer" : resolved;
}

// Shared by the preview and PNG renderer, so an export retains its chosen palette.
export const shareCardPalettes = {
  light: {
    background: "#f5f3ee",
    foreground: "#24251f",
    muted: "#65665e",
    accent: "#615a4e",
    line: "#c7c1b4",
  },
  dark: {
    background: "#171817",
    foreground: "#f4f2eb",
    muted: "#aaa9a2",
    accent: "#d7c9ab",
    line: "#54594f",
  },
  explorer: {
    background: "#101016",
    foreground: "#f5f2fc",
    muted: "#b0aabc",
    accent: "#bfabff",
    line: "#66547f",
  },
} as const;

// Sparse contour curves around the edges. One geometry drives SVG and Canvas.
export const shareCardContours = [
  ["M", 780, -65, "C", 650, 85, 1180, 20, 1260, 210],
  ["M", 830, -65, "C", 700, 85, 1230, 20, 1310, 210],
  ["M", 880, -65, "C", 750, 85, 1280, 20, 1360, 210],
  ["M", -70, 370, "C", 160, 400, 30, 600, 370, 690],
  ["M", -90, 415, "C", 140, 445, 10, 645, 350, 735],
] as const;

export function shareCardContourPath() {
  return shareCardContours.map((path) => path.join(" ")).join(" ");
}

export function paintShareCardContours(ctx: CanvasRenderingContext2D, theme: ShareCardTheme) {
  ctx.save();
  ctx.strokeStyle = shareCardPalettes[theme].line;
  ctx.globalAlpha = 0.24;
  ctx.lineWidth = 1.5;
  for (const [, x, y, , cx1, cy1, cx2, cy2, ex, ey] of shareCardContours) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(cx1, cy1, cx2, cy2, ex, ey);
    ctx.stroke();
  }
  ctx.restore();
}
