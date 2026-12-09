import { paintShareCardContours, shareCardPalettes, type ShareCardTheme } from "./share-card-theme";
import QRCode from "qrcode/lib/browser.js";
import { formatDate, type Thesis } from "./theses";

export function thesisCardQr(thesis: Pick<Thesis, "local">, url: string) {
  if (thesis.local || !url) return null;
  const parsed = new URL(url);
  if (!["https:", "http:"].includes(parsed.protocol) || !parsed.pathname.startsWith("/thesis/"))
    throw new Error("A published thesis URL is required.");
  return QRCode.create(url, { errorCorrectionLevel: "Q" }).modules;
}
export type CardQr = NonNullable<ReturnType<typeof thesisCardQr>>;

export function qrSvgPath(qr: CardQr) {
  const paths: string[] = [];
  for (let row = 0; row < qr.size; row++)
    for (let col = 0; col < qr.size; col++)
      if (qr.get(row, col)) paths.push(`M${col + 4} ${row + 4}h1v1h-1z`);
  return paths.join("");
}

// Bounded text prevents long headlines and handles from colliding with the QR.
export function cardLines(
  ctx: Pick<CanvasRenderingContext2D, "measureText">,
  text: string,
  width: number,
  limit: number,
) {
  const lines: string[] = [];
  let remaining = text.replace(/\s+/g, " ").trim();
  while (remaining && lines.length < limit) {
    let count = 0;
    const chars = Array.from(remaining);
    while (
      count < chars.length &&
      ctx.measureText(chars.slice(0, count + 1).join("")).width <= width
    )
      count++;
    count = Math.max(1, count);
    let end = count;
    if (count < chars.length) {
      const space = chars.slice(0, count).lastIndexOf(" ");
      if (space > 0) end = space;
    }
    let line = chars.slice(0, end).join("").trim();
    remaining = chars.slice(end).join("").trim();
    if (remaining && lines.length === limit - 1) {
      while (line && ctx.measureText(line + "…").width > width)
        line = Array.from(line).slice(0, -1).join("");
      line += "…";
    }
    lines.push(line);
  }
  return lines;
}

export function drawThesisShareCard(
  canvas: HTMLCanvasElement,
  thesis: Thesis,
  url: string,
  logo: CanvasImageSource | null = null,
  theme: ShareCardTheme = "light",
) {
  const qr = thesisCardQr(thesis, url);
  if (!thesis.local && !qr) throw new Error("The thesis link is still loading. Please retry.");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser could not generate the card.");
  const palette = shareCardPalettes[theme];
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, 1200, 630);
  paintShareCardContours(ctx, theme);
  ctx.fillStyle = palette.foreground;
  ctx.font = "900 47px Arial, sans-serif";
  if (logo) ctx.drawImage(logo, 60, 40, 64, 64);
  ctx.fillText("THESIS.", logo ? 145 : 60, 90);
  ctx.fillStyle = palette.accent;
  ctx.font = "700 25px Arial, sans-serif";
  ctx.fillText(
    cardLines(ctx, `${thesis.ticker} / ${thesis.position.toUpperCase()}`, 730, 1)[0] ?? "",
    60,
    155,
  );
  ctx.fillStyle = palette.foreground;
  ctx.font = "bold 50px Arial, sans-serif";
  cardLines(ctx, thesis.headline, 730, 3).forEach((line, i) =>
    ctx.fillText(line, 60, 240 + i * 57),
  );
  ctx.fillStyle = palette.foreground;
  ctx.font = "bold 24px Arial, sans-serif";
  ctx.fillText(
    cardLines(ctx, `THESIS by @${thesis.profileHandle ?? thesis.handle}`, 730, 1)[0] ?? "",
    60,
    528,
  );
  ctx.fillStyle = palette.muted;
  ctx.font = "19px Arial, sans-serif";
  ctx.fillText(`${formatDate(thesis.date)} · CONVICTION ${thesis.conviction}/10`, 60, 565);
  if (qr) {
    // Four white modules around every edge; integer pixels keep exported modules sharp.
    const scale = Math.floor(320 / (qr.size + 8));
    const size = (qr.size + 8) * scale;
    const x = 840 + Math.floor((320 - size) / 2),
      y = 165;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#000000";
    for (let row = 0; row < qr.size; row++)
      for (let col = 0; col < qr.size; col++)
        if (qr.get(row, col))
          ctx.fillRect(x + (col + 4) * scale, y + (row + 4) * scale, scale, scale);
    ctx.fillStyle = palette.foreground;
    ctx.font = "bold 21px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Scan to read", 1000, 526);
    ctx.fillText("the full thesis", 1000, 556);
    ctx.textAlign = "start";
  } else {
    ctx.font = "bold 22px Arial, sans-serif";
    ctx.fillText("LOCAL DEMO · NOT A PUBLIC LINK", 60, 602);
  }
}
