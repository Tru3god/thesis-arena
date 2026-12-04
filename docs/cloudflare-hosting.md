# Independent Cloudflare hosting

This deployment uses Vite, TanStack Start and Nitro directly. The editor build remains unchanged.

## Workers Builds
- Repository: Tru3god/thesis-arena, main after this change is merged.
- Build command: `bun run build --config vite.cloudflare.config.ts`
- Deploy command: `npx wrangler deploy`
- Root: `/`
- Disable preview builds initially.
- Do not run the editor build command for this deployment.

## Build variables
Set VITE_SUPABASE_URL and SUPABASE_URL to the destination project URL.
Set VITE_SUPABASE_PUBLISHABLE_KEY and SUPABASE_PUBLISHABLE_KEY to that project's publishable key.
Set VITE_PRIVY_APP_ID and PRIVY_APP_ID to the EXISTING Privy app ID.
Set VITE_AUTH_PROVIDER=supabase to route Google OAuth through Supabase instead of the editor's login broker.
If the existing Privy app requires VITE_PRIVY_CLIENT_ID, preserve its existing client ID.
Never put service-role keys, Privy secrets or signing keys in VITE_ variables.

## Worker runtime variables
Build variables are not a substitute for Worker runtime bindings.
After project creation, configure Settings > Variables and Secrets with SUPABASE_URL,
SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY (encrypted), PRIVY_APP_ID,
and PRIVY_APP_SECRET (encrypted) as required by the existing server code.
Configure remaining provider settings from the existing deployment separately.
Do not enable billing workers, scheduled settlement, or payment feature gates during initial migration.
wrangler.jsonc preserves dashboard variables and defines no scheduled triggers.

## Before cutover
1. Set Supabase Site URL and exact authentication callback URLs to the new origin.
2. Reconfigure existing Google OAuth credentials and authorize the destination Supabase /auth/v1/callback.
3. Update custom JWT issuer/JWKS settings on the EXISTING Privy app for the destination Supabase project; retain sub as user identifier and authenticated as audience. Confirm stable user IDs first.
4. Allow the new origin in Privy.
5. Restore the original custom auth.users signup trigger (excluded by the app schema restore), and verify new profile creation.
6. Check stored absolute avatar URLs for the old backend and migrate only the known storage origin.
7. Test login, password reset, private images, existing wallet access and logout before making this the primary site.
8. Reconfigure Edge Functions, secrets and scheduled work separately. Never run renewal workers on both deployments.

## Validation
Run typecheck, the hosting-auth tests and the independent build.
A successful build does not verify a deployed Worker, external login providers, or transactions.
