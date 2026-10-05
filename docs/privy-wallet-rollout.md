# Privy embedded Solana wallet rollout

This change keeps Supabase Auth as THESIS's account system. It introduces an optional user-owned Privy Solana wallet with Create wallet, Copy address, Export wallet and Verify wallet actions. Purchases use sign-only transactions and the existing THESIS backend for validation, broadcast and finalized settlement. No new SQL migration is needed for this change. Do not remove existing wallet bindings or payment records.

## 1. Privy app settings

Public App ID: `cmuvl66pw000f0cjybbwni2zb`. The client already uses it; `VITE_PRIVY_APP_ID` can override it for another environment. This ID is public. Do not add the Privy app secret to frontend variables.

In App settings, allow the exact origin used to access THESIS:

`https://d8472f1d-bcb1-42c9-9630-ab88d5cca1f9.lovableproject.com`

Also allow the actual published domain or separate preview origin you test. Add localhost only to your development app when needed. Do not use a wildcard production origin.

In User management → Authentication → JWT integration, retain the configuration you saved:

| Setting                   | Value                                                                    |
| ------------------------- | ------------------------------------------------------------------------ |
| User identifier claim     | `sub`                                                                    |
| Sub-user claim            | Empty                                                                    |
| JWKS                      | `https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1/.well-known/jwks.json` |
| Environment               | Client-side only                                                         |
| Required audience         | `authenticated`                                                          |
| Required additional claim | `iss`                                                                    |
| Issuer value              | `https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1`                       |

Require audience and issuer validation. The SDK verifies that the linked custom-auth user matches the current Supabase UUID before any wallet action. A valid public JWKS response alone does not prove that an actual Supabase session can authenticate with Privy.

Enable user-owned Solana embedded wallets and user export. Do not configure app-controlled ownership, a server export quorum, delegated signing or offline backend signers. Configure supported recovery and MFA methods in Privy before inviting funded users. THESIS does not implement a custom seed-phrase form, key storage or key export endpoint.

## 2. Merge and sync

After the PR checks pass and you approve merging, allow Lovable to sync the commit. Keep `THESIS_CHECKOUT_ENABLED` unset or false and deployment ingestion disabled. No database query is required for this wallet UI increment.

## 3. Test wallet creation and export without funds

1. Sign in through the existing THESIS login. Open your profile and find Research wallet.
2. Choose Create wallet. If authentication fails, verify the exact app ID, allowed origin and JWT issuer/audience settings above. Do not share your session token.
3. Confirm a Solana address appears. Copy address and reload: it should remain the same.
4. Choose Export wallet. Privy should open its secure export UI. THESIS must never show or receive the private key. Test privately using an unfunded test account; do not send the key to anyone or include it in screenshots.
5. Sign out and sign into a second THESIS account. Its wallet must be different and the first account's wallet must never appear as its active wallet.
6. Confirm cancelled creation/export leaves the app usable. Test on mobile Safari and Chrome and with your recovery/MFA configuration.

Accounts previously bound to a different wallet can create/export their embedded wallet, but verification and new purchases are blocked with a migration-required message. Their old bindings and payment records remain intact. Do not work around this by editing SQL records. An explicit migration is a later stage.

## 4. Message proof and devnet checkout

Verify wallet uses the existing server challenge flow. It requires the previously documented server wallet origin and Solana genesis configuration. Those backend settings are separate from the public Privy app ID. A message proof never transfers funds.

Transaction signing selects mainnet or devnet from the backend's configured genesis hash. Unsupported networks are rejected. Privy’s documented default Solana RPC plugin supplies wallet-modal network access using the public app ID; THESIS still verifies and broadcasts purchases through its separately configured trusted backend RPC. The wallet signature must preserve the exact transaction message and existing quote signature before submission to the existing backend. Privy does not broadcast the purchase directly.

Use the existing verified-checkout devnet guide for a test deployment, asset and test-token purchase. Do not enable mainnet checkout until real Supabase/Privy JWT authentication, export, account switching, cancelled signing, co-signature preservation, expired quotes, pending recovery and finalized exact-edition access have passed end to end. Wallet creation does not eliminate SOL network fees.

## Scope and validation

No balances, general transfer flow, Base wallet, address migration, automatic payouts or new live payment deployment are included. The existing checkout flag controls payments. Automated checks cover verified session matching, anonymous/revoked/switching sessions, explicit embedded-wallet selection, secure export dispatch, and purchase-message/signature preservation. Actual Privy authentication, export and funded devnet checkout require dashboard-backed browser testing after sync.

## Wallet login recovery

Choose **Retry wallet login** after an authentication error. THESIS refreshes the current verified Supabase session and asks Privy to authenticate again. It verifies the exact access token with Supabase Auth and checks that the active account has not changed. A legacy token gets at most one automatic refresh attempt per account; unsuccessful signing-key configuration is reported instead of repeatedly refreshing.

If the page still reports an older signing key, open THESIS outside the Lovable editor, sign out and sign in again. If a newly issued session still fails, confirm with Lovable Cloud/Supabase that the **current** Auth signing key issues ES256 or RS256 tokens with a `kid` exposed by the project's JWKS endpoint. A public ES256 key can be a standby key; its presence alone does not establish that the session was issued with it. Do not revoke existing keys or switch off issuer/audience checks as a workaround. No token, seed phrase, app secret or service-role key should be copied into the UI or shared for troubleshooting.

Provider failures now display a bounded error code when available, rather than arbitrary provider response content. Check the saved Privy app's client-side JWT environment, `sub`, exact issuer, `authenticated` audience and JWKS endpoint if retry still fails. Account/profile/wallet bindings are never replaced by retry.

Payment verification is separate. Its status query starts after an embedded wallet is ready and has an address. It can be retried independently; failed/unconfigured payment verification does not disable creating or exporting the embedded wallet. Configured financial requests still require the existing verified account/session checks. Checkout signing maps the full trusted mainnet/devnet genesis hash to Wallet Standard's chain name; shortened genesis identifiers are rejected.
