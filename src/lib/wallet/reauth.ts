import { WalletFault } from "./errors";

/** Only call with claims authenticated by requireSupabaseAuth, never browser-decoded claims. */
export function recentEmailVerification(claims: unknown, requestedAt: number, now = Date.now()) {
  const amr = (claims as { amr?: unknown })?.amr;
  if (
    !Number.isSafeInteger(requestedAt) ||
    requestedAt > now ||
    now - requestedAt > 3600000 ||
    !Array.isArray(amr)
  )
    throw new WalletFault("Open the new verification email link, then check verification again.");
  const timestamps = amr
    .filter(
      (entry) =>
        entry &&
        ["otp", "magiclink"].includes(entry.method) &&
        Number.isSafeInteger(entry.timestamp),
    )
    .map((entry) => entry.timestamp * 1000)
    .filter(
      (time) => time >= Math.floor(requestedAt / 1000) * 1000 && time <= now && now - time < 120000,
    );
  if (!timestamps.length)
    throw new WalletFault(
      "Email verification is missing or expired. Open your new login link and try again.",
    );
  return Math.max(...timestamps) + 120000;
}
