import { getRequest } from "@tanstack/react-start/server";

// Read per request: Cloudflare bindings are not available at module startup.
export function historyApiKey(): string | undefined {
  try {
    const request = getRequest() as Request & {
      runtime?: { cloudflare?: { env?: Record<string, unknown> } };
    };
    const binding = request.runtime?.cloudflare?.env?.["ETHERSCAN_API_KEY"];
    if (typeof binding === "string" && binding.trim()) return binding.trim();
  } catch {
    // Node development/tests may have no active HTTP request.
  }
  return process.env["ETHERSCAN_API_KEY"]?.trim() || undefined;
}
