import { getRequest } from "@tanstack/react-start/server";

type TipSetting =
  | "THESIS_TIPS_ENABLED"
  | "THESIS_TIPS_SOLANA_TREASURY"
  | "THESIS_RESEARCH_CHECKOUT_ENABLED"
  | "THESIS_RENEWAL_AUTHORIZATION_ENABLED"
  | "THESIS_RENEWALS_ENABLED"
  | "THESIS_RENEWAL_JOB_SECRET"
  | "PRIVY_BILLING_QUORUM_ID"
  | "PRIVY_POLICY_OWNER_QUORUM_ID"
  | "PRIVY_BILLING_AUTHORIZATION_KEY"
  | "PRIVY_APP_ID"
  | "VITE_PRIVY_APP_ID"
  | "PRIVY_APP_SECRET";

// Cloud secrets may be request bindings rather than Node process variables.
// Read each request afresh, including an explicit false/empty value.
export function tipSetting(name: TipSetting): string | undefined {
  try {
    const request = getRequest() as Request & {
      runtime?: { cloudflare?: { env?: Record<string, unknown> } };
    };
    const env = request.runtime?.cloudflare?.env;
    if (env && Object.prototype.hasOwnProperty.call(env, name)) {
      const value = env[name];
      return typeof value === "string" ? value.trim() : undefined;
    }
  } catch {
    // Local development/tests may have no active HTTP request.
  }
  return process.env[name]?.trim();
}
