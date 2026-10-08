import { getRequest } from "@tanstack/react-start/server";
export function marketConfig() {
  let bindings: Record<string, unknown> | undefined;
  try {
    const request = getRequest() as Request & {
      runtime?: { cloudflare?: { env?: Record<string, unknown> } };
    };
    bindings = request.runtime?.cloudflare?.env;
  } catch {
    /* Node development/tests may have no active request. */
  }
  const read = (name: string): string | undefined => {
    const binding = bindings?.[name];
    return (
      (typeof binding === "string" ? binding.trim() : "") || process.env[name]?.trim() || undefined
    );
  };
  return {
    demoKey: read("COINGECKO_DEMO_API_KEY"),
    proKey: read("COINGECKO_PRO_API_KEY"),
    cmcKey: read("COINMARKETCAP_API_KEY"),
    cmcIds: read("COINMARKETCAP_TOKEN_IDS_JSON"),
  };
}
