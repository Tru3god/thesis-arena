# THESIS wallet-only rollout

This replaces the previous removed wallet integration. It does not restore checkout, platform payments, escrow signing, subscriptions, tips, rewards or creator payouts. Existing research and financial records remain untouched. This branch is code tested; production wallet creation, sends and exports are not yet verified.

## Inspection findings

The app is React 19 with TanStack Start/Vite, hosted through Lovable's Cloudflare build. Supabase Auth remains the source of identity; email/password and Google OAuth already work. The shared SessionProvider owns login/profile state. `/profile` renders the research dashboard, and `/wallet` is now reachable through that dashboard and desktop/mobile navigation. Public profiles never show another user's wallet metadata.

The repository contains the existing Stage B schema and subsequent migrations for profiles, theses, comments, votes, updates, saved theses, follows, market data, resolution, images, unique views, drafts, collections, research editions and private commerce/escrow history. The prior removal PR removed Privy and checkout code but preserved applied tables. Existing commerce wallet bindings are chain-specific payment ownership proofs, not embedded wallet identities; they are not reused to authorize this wallet-only phase. One new `user_embedded_wallets` metadata table stores server-verified provider IDs, family, address, supported networks, status and timestamps. RLS restricts reads to the owner. Browser writes are forbidden; the backend verifies the current Supabase user and looks up that user's custom-auth identity directly in Privy before recording anything. Rebinding addresses/users is rejected. Active auth sessions are required for backend reads/writes.

The connected Supabase connector currently shows `srjausujcfoyoxypgbaj`, while the actual THESIS Lovable Cloud project is `zeppwpskrwjknwoevgsc`. No migration was applied through that mismatched connector. Inspect and run the migration in the THESIS project's SQL editor, not the other project.

## 1. Privy dashboard

Use the THESIS Privy app. The previously provided public App ID is `cmuvl66pw000f0cjybbwni2zb`; confirm it is still the intended app before using it.

1. Enable/request Custom authentication under Integrations. Merely enabling a JWT login configuration is not a substitute for that integration being provisioned.
2. Under User management → Authentication → JWT integration, enable client-side JWT authentication. Use the Supabase asymmetrically signed JWTs already issued to THESIS users, with:

| Setting                 | Value                                                                    |
| ----------------------- | ------------------------------------------------------------------------ |
| JWKS endpoint           | `https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1/.well-known/jwks.json` |
| User ID claim           | `sub`                                                                    |
| Issuer, if configured   | `https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1`                       |
| Audience, if configured | `authenticated`                                                          |
| Environment             | Client, or client and server                                             |

3. Enable embedded Ethereum and Solana wallets and client-side key export. Leave additional signers, server signing, delegated custody, smart-account payment automation and gas sponsorship disabled.
4. Add the actual deployed THESIS domain and the exact Lovable preview origin to the allowed origins. Domain changes require revisiting this setting. Supply an App Client ID only if you use a configured app client.
5. Keep wallet passkey/authenticator methods available as optional protection under User management → Authentication → MFA; do not require every user to enroll. Users may open Wallet Settings → Optional wallet security to use Privy's enrollment UI. Existing enrolled factors/provider policies remain effective. THESIS export requires only the dedicated warning acknowledgement, while send verification remains unchanged. User-controlled key access is an intentional self-custody property.

The earlier `missing_or_invalid_token` error was not confirmed resolved. This integration stops authentication retries after rejection; it does not pretend wallet creation succeeded. If that error persists with these exact settings and a valid ES256 session, resolve Privy's integration provisioning with Privy support before testing assets. Do not change Supabase users, turn off signature checks or keep retrying the rejected token.

## 2. Environment configuration

Set these values in the project's deployment environment, then rebuild/publish. Only `VITE_*` values are browser-visible.

| Variable                     | Visibility            | Purpose                                                                                                                        |
| ---------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_PRIVY_APP_ID`          | Public                | THESIS's Privy App ID                                                                                                          |
| `VITE_PRIVY_CLIENT_ID`       | Public, optional      | Configured Privy app client ID, if used                                                                                        |
| `PRIVY_APP_SECRET`           | Server only           | Privy backend user lookup; used only to verify linked wallet metadata                                                          |
| `PRIVY_APP_ID`               | Server only, optional | Same App ID, fallback if the runtime doesn't supply `VITE_PRIVY_APP_ID`                                                        |
| `ETHERSCAN_API_KEY`          | Server only           | Etherscan v2 history and ERC-20 discovery across the selected EVM chains; your plan must cover Ethereum, Base, BNB and Polygon |
| `WALLET_SOLANA_RPC_URL`      | Server only, optional | Production Solana mainnet RPC for balance, transfer simulation/fees and confirmation                                           |
| `WALLET_ETHEREUM_RPC_URL`    | Server only, optional | Ethereum mainnet RPC                                                                                                           |
| `WALLET_BASE_RPC_URL`        | Server only, optional | Base mainnet RPC                                                                                                               |
| `WALLET_BNB_RPC_URL`         | Server only, optional | BNB Chain mainnet RPC                                                                                                          |
| `WALLET_POLYGON_RPC_URL`     | Server only, optional | Polygon mainnet RPC                                                                                                            |
| `VITE_WALLET_SOLANA_RPC_URL` | Public, optional      | Browser-safe mainnet RPC for Privy's Solana signing/broadcast UI                                                               |
| `VITE_WALLET_SOLANA_WS_URL`  | Public, optional      | Corresponding browser-safe mainnet WebSocket endpoint                                                                          |

Supabase's existing server and browser configuration is reused, including the existing server-only service-role credential. No wallet private key, seed phrase, encryption key or transaction-signing secret is required from THESIS. Never prefix the Privy app secret or server provider keys with `VITE_`. Browser RPC URLs must be public or use a provider credential explicitly designed for browser use and restricted to THESIS origins. Public default RPCs are implemented, but their quotas/reliability are not a production SLA. Use production providers appropriate to your traffic.

## 3. Apply wallet metadata migration

In THESIS's Lovable Cloud SQL editor, run the complete `supabase/migrations/20261006015339_embedded_multichain_wallet_metadata.sql` once, as the database owner. It creates only the wallet metadata table and two guarded functions. It does not drop, truncate, edit existing tables, expose another user's wallet or activate commerce. If a conflicting table/function already exists, inspect it rather than deleting it or rerunning a partial script.

Then run `supabase/verify_embedded_wallets.sql`. Every boolean should be true. The wallet needs this migration and working server environment configuration before it can reach Ready.

## 4. Re-authentication email

Send verification supports the existing login-link email and numeric OTP templates. THESIS sends the authenticated account's email a link returning to the current origin's `/wallet`; ensure this URL is allowed in Supabase Auth redirect URLs. No template edit or branded-email upgrade is required. After clicking the link, return to Wallet → Settings, confirm the warning and select **Check verification**. The server validates the current account and signed Supabase `amr` email authentication timestamp: it must follow the request and be less than two minutes old. Refreshing an access token does not count as reauthentication. Only a non-sensitive request timestamp is kept in browser storage to survive a new tab or refresh; this is not proof of verification. The existing numeric code route remains available if your email includes a code. The isolated code-verification session is signed out and never returned to the browser. Both send verification flows require a separate explicit send confirmation; neither automatically signs. Export uses the warning-only flow below. For login links, the two-minute window starts when the link is used. Use the same browser and origin; if an email opens a different browser, reopen the link in the THESIS browser. Email rate limits still apply.

## Supported operations and limits

- One EVM wallet is reused across Ethereum (1), Base (8453), BNB Chain (56) and Polygon (137); Solana mainnet has a separate wallet/address. Missing families are created once after the verified Privy identity matches the THESIS account. Existing wallets are reused.
- Native balances are RPC reads. Solana discovers token accounts, including unsupported Token-2022 accounts. EVM discovery uses up to 30 recent ERC-20 transfers and up to 20 token contracts per view, combined with user-added contracts. It is bounded discovery, not a promise to enumerate every historical holding. Users can add ERC-20 contracts on the selected network. No price, portfolio dollar value or balance is fabricated when an API fails.
- Sending supports native assets, standard ERC-20 and ordinary legacy SPL tokens. Token-2022/frozen assets are displayed as unsupported for sending. No swaps, bridges, NFT transfers, platform recipients, spending allowances, revenue splits or stablecoin-specific payment flow is added. Nonstandard/taxed/rebasing tokens may have additional transfer restrictions; the UI does not certify arbitrary contracts as safe.
- Estimates use live gas/simulation, include Base L1 data fees and Solana recipient token-account rent when required. Privy handles user approval/signing and broadcast. The backend has no wallet signing/export endpoint. On-chain fees can change between estimate and signing.
- History includes Solana signatures and Etherscan direct/ERC-20 transfers, bounded to recent activity. Status checks require Solana finalization or an EVM receipt with three blocks of depth; EVM depth is a UI confirmation convention, not irrevocable finality. Public transaction hashes submitted in this browser are stored locally per user for pending confirmation recovery. RPC outages leave transactions pending, not falsely confirmed. Use the explorer for complete internal/NFT activity or an uncertain broadcast before retrying.
- Receiving QR codes contain only the exact selected address, labelled with the mainnet. Export is Privy's secure cross-origin modal, with EVM hex and Solana Base58 private-key formats. No BIP-39 recovery phrase is invented. THESIS does not read the modal's credential, return it from an API, persist it or send it to logging/analytics.

## 5. Required live acceptance checks

Local automated tests and a production build do not verify a real Privy app or a funded transaction. Complete and record these checks before describing this phase as live/complete:

- Fresh THESIS account → correct Privy custom-auth identity → both EVM and Solana wallets. Reload; confirm no duplicate wallet is created.
- Existing account → reuse the same addresses. Sign out/switch accounts; confirm the previous account's address, balances, cached queries and operations are hidden.
- Select all five mainnets; native balances and addresses match their explorers. Verify ERC-20 and SPL holdings with actual records. Force an RPC/indexer failure; confirm an unavailable state rather than a fake zero.
- Copy addresses; scan receiving QR on another device and compare the full address and selected network. Receive a small amount from a wallet you control and wait for its actual balance/history.
- Review a small native transfer on Solana and an EVM network you control, including gas/rent. Confirm no signature occurs before email verification and explicit approval. Approve via Privy and verify the actual recipient/amount/hash in the explorer. Test a small supported token transfer separately on the intended chain.
- Cancel signing, expire a code/estimate, reject an unsupported token, insufficient gas and wrong RPC network; no accidental retry or automatic replacement send should occur. Refresh a pending transfer and observe the actual confirmed/failed state.
- Settings → Export Private Key → acknowledge warning → Reveal Private Key → Privy's secure window. Export each family and privately test import into a compatible external client using that client's official instructions. Compare the derived public address; never submit the exported credential to THESIS or a support conversation. Wallet compatibility cannot be claimed tested until this is done.
- Confirm the SQL verification booleans, no frontend app secret/service key, no database credential columns, and no app request/log/analytics containing exported credentials. Confirm provider MFA enrollment/verification on the real app.

## Verification performed in development

Run `bun run typecheck`, `bun run test`, `bun run test:database`, changed TypeScript lint, `bun run build`, and `node scripts/test-wallet-infrastructure-build.mjs`. Tests use isolated synthetic fixtures only; none are inserted into production. The build guard checks that privileged metadata writes/provider credentials remain server-only and that removed monetization checkout endpoints/signing keys are not restored.

Official references: [Supabase JWT integration](https://docs.privy.io/recipes/authentication/using-supabase-for-custom-auth), [JWT subscription hook](https://docs.privy.io/authentication/user-authentication/jwt-based-auth/usage), [custom auth setup](https://docs.privy.io/authentication/user-authentication/jwt-based-auth/setup), [wallet export](https://docs.privy.io/wallets/wallets/export), [wallet MFA](https://docs.privy.io/authentication/user-authentication/mfa/setup), [Solana signing](https://docs.privy.io/recipes/solana/getting-started-with-privy-and-solana), [Supabase OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless), [Etherscan transactions](https://docs.etherscan.io/api-reference/endpoint/txlist), [ERC-20 transfers](https://docs.etherscan.io/api-reference/endpoint/tokentx).

## Balance provider troubleshooting

The default Solana HTTP/WebSocket and Base HTTP endpoints use PublicNode. Existing dedicated `WALLET_SOLANA_RPC_URL`, `WALLET_BASE_RPC_URL` and browser Solana overrides still take precedence. An existing override must be corrected separately if it fails; changing the default does not replace it. Public endpoints can still rate limit requests.

If Ethereum balances load while Solana or Base fails, do not change Privy JWT settings. Check the selected network RPC configuration and refresh assets/history. Solana balances and history use its RPC; EVM history and automatic ERC-20 discovery additionally require a server-only `ETHERSCAN_API_KEY`. Add that key to the application server environment, never to a `VITE_` variable or frontend code. The key is separate from the Privy app secret.

After deployment verify Solana shows a numeric SOL balance (including zero) and Base shows a numeric ETH balance. Then test receive/copy/QR and review a send quote before any transfer. These provider changes do not prove send or export works.

## Private-key export: warning and acknowledgement

Wallet → Settings → **Export Private Key** opens a dedicated warning dialog. **Reveal Private Key** stays disabled until the user checks “I understand that anyone with this private key can access and move my assets.” Cancel, dismiss and reopen reset acknowledgement. Confirmation invokes only Privy's existing official EVM or Solana `useExportWallet` UI with the selected address; the existing account/ownership checks remain. THESIS does not request email OTP, SMS, TOTP or passkey verification for export. Send verification and THESIS login are unchanged. Close Privy's sensitive window to return to settings; the THESIS return state contains no credential.

**Optional wallet security** opens Privy's existing enrollment UI independently of export. Do not force all users to enroll. Keep passkey/authenticator protection optional. Provider-side settings and users' already-enrolled MFA can still cause Privy to prompt; THESIS cannot bypass those provider controls. In the Privy dashboard, review the existing wallet MFA requirements before rollout so the app does not mandate MFA for all users by default. Do not remove an existing user's enrolled security factor on their behalf.

Live checks after merge: test an un-enrolled account on both Solana and EVM; export should proceed after warning acknowledgement without a THESIS verification prompt. Cancel and reopen must reset the checkbox. Confirm the official Privy window can close and return to settings. Never share screenshots containing exported keys. Confirm configured provider protection still works for users who opted in. No database migration is needed.
