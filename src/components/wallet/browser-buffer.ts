import { Buffer } from "buffer/";

// Privy's Solana transaction dependencies use the Node Buffer global.
// Install only in the browser, before importing the wallet SDK.
export function ensureWalletBuffer() {
  if (typeof window === "undefined") return;
  const browser = globalThis as unknown as { Buffer?: typeof Buffer };
  browser.Buffer ??= Buffer;
}
