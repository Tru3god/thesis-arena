import QRCode from "qrcode/lib/browser.js";
import { avatarPath, usernameSchema, type PublicProfile } from "./profile-input";
import { cardLines } from "./thesis-share-card";
import { loadBrandLogo } from "./brand";

export function publicProfileUrl(origin: string, username: string) {
  const base = new URL(origin);
  if (!["https:", "http:"].includes(base.protocol))
    throw new Error("A public web URL is required.");
  return `${base.origin}/profile/${usernameSchema.parse(username)}`;
}
export function profileCardQr(url: string) {
  const parsed = new URL(url);
  const username = parsed.pathname.match(/^\/profile\/([a-z0-9_]{3,24})$/)?.[1];
  if (!username || publicProfileUrl(parsed.origin, username) !== url)
    throw new Error("A canonical public profile URL is required.");
  return QRCode.create(url, { errorCorrectionLevel: "Q" }).modules;
}

/** Only load this user's validated Supabase avatar, with CORS. Never taint the export. */
async function loadAvatar(profile: PublicProfile): Promise<HTMLImageElement | null> {
  const project = import.meta.env["VITE_SUPABASE_URL"];
  if (!project || !avatarPath(profile.avatar_url, profile.id, project)) return null;
  return new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(null), 8000);
    image.crossOrigin = "anonymous";
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = profile.avatar_url!;
  });
}

export function drawProfileShareCard(
  canvas: HTMLCanvasElement,
  profile: PublicProfile,
  url: string,
  avatar: CanvasImageSource | null = null,
  logo: CanvasImageSource | null = null,
) {
  if (url !== publicProfileUrl(new URL(url).origin, profile.username))
    throw new Error("The card link must belong to this profile.");
  const qr = profileCardQr(url);
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser could not generate the card.");
  ctx.fillStyle = "#171817";
  ctx.fillRect(0, 0, 1200, 630);
  ctx.textAlign = "start";
  ctx.fillStyle = "#f4f2eb";
  ctx.font = "900 47px Arial, sans-serif";
  if (logo) ctx.drawImage(logo, 60, 40, 64, 64);
  ctx.fillText("THESIS.", logo ? 145 : 60, 90);
  ctx.save();
  ctx.beginPath();
  ctx.arc(136, 228, 76, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#f4f2eb";
  ctx.fillRect(60, 152, 152, 152);
  if (avatar) {
    // Browser avatars have natural dimensions; preserve their aspect ratio with a center crop.
    const image = avatar as HTMLImageElement;
    const width = image.naturalWidth || 152,
      height = image.naturalHeight || 152;
    const edge = Math.min(width, height);
    ctx.drawImage(avatar, (width - edge) / 2, (height - edge) / 2, edge, edge, 60, 152, 152, 152);
  } else {
    ctx.fillStyle = "#171817";
    ctx.font = "bold 60px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      Array.from(profile.display_name.trim() || profile.username)[0]!.toUpperCase(),
      136,
      250,
    );
  }
  ctx.restore();
  ctx.fillStyle = "#f4f2eb";
  ctx.font = "bold 46px Arial, sans-serif";
  ctx.fillText(cardLines(ctx, `@${profile.username}`, 730, 1)[0] ?? "", 60, 375);
  ctx.font = "28px Arial, sans-serif";
  cardLines(ctx, profile.bio ?? "", 730, 4).forEach((line, i) =>
    ctx.fillText(line, 60, 435 + i * 38),
  );
  const scale = Math.floor(320 / (qr.size + 8)),
    size = (qr.size + 8) * scale;
  const x = 840 + Math.floor((320 - size) / 2),
    y = 165;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = "#000000";
  for (let row = 0; row < qr.size; row++)
    for (let col = 0; col < qr.size; col++)
      if (qr.get(row, col))
        ctx.fillRect(x + (col + 4) * scale, y + (row + 4) * scale, scale, scale);
  ctx.fillStyle = "#f4f2eb";
  ctx.font = "bold 27px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Scan to view profile", 1000, 540);
}

export async function generateProfileCard(profile: PublicProfile, url: string) {
  const [avatar, logo] = await Promise.all([loadAvatar(profile), loadBrandLogo()]);
  const canvas = document.createElement("canvas");
  drawProfileShareCard(canvas, profile, url, avatar, logo);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) =>
        value ? resolve(value) : reject(new Error("Could not export the card. Please retry.")),
      "image/png",
    ),
  );
  return { blob, avatarIncluded: !!avatar };
}
