# Wallet integration removal

Historical guide: the later wallet-only phase supersedes this removal stage. Follow [embedded wallet rollout](embedded-wallet-rollout.md) for current configuration; do not remove active wallet credentials based on this historical guide. Monetization checkout remains removed.

The product owner requested removal of all wallet setup. After this change is merged and synced, THESIS no longer initializes Privy, exchanges Supabase tokens with a wallet provider, connects external wallets, creates/exports wallets, verifies wallet ownership, signs or broadcasts purchases, or exposes wallet checkout/recovery server functions. Old checkout environment flags cannot turn those removed features back on.

The wallet SDK, browser adapter/polyfills, native escrow program setup, wallet CI workflow and obsolete installation/rollout guides are removed from the active repository. Git history retains the previous source. Database migration history and the existing private wallet, payment, entitlement and escrow records remain intact; nothing is dropped, truncated or overwritten. Existing SQL security regression tests retain Solana key utilities as development-only dependencies. They never call a wallet service or send a transaction.

Supabase authentication, public research, profiles, follows, analytics, author edition publishing and existing authorized edition access continue to use the existing database. Token discovery, market snapshots, charts and automatic prediction resolution are unchanged. Research purchases are currently unavailable.

## External configuration cleanup

The repository change cannot remove settings saved in the owner's Lovable Cloud or Privy dashboards. Once the removal is synced, remove these variables from THESIS's deployment environments **if present**:

- `VITE_PRIVY_APP_ID`
- `THESIS_WALLET_ORIGIN`
- `THESIS_SOLANA_GENESIS_HASH`
- `THESIS_SOLANA_RPC_URL`
- `THESIS_ESCROW_DEPLOYMENT_ID`
- `THESIS_SOLANA_QUOTE_SEED`
- `THESIS_CHECKOUT_COMMITMENT_KEY`
- `THESIS_CHECKOUT_ENABLED`

Disable the THESIS app's custom authentication and JWT integration in Privy if the app will no longer be used. No Privy app secret was introduced into frontend code. Any wallet-provider credentials added directly to a hosted dashboard should also be removed there. Do not remove Supabase Auth/database keys, market-provider keys, automatic-settlement job secrets or other non-wallet configuration.

No SQL is required for this removal. Do not delete historical financial records, alter applied migrations, erase local pending transaction references, close any independently deployed on-chain accounts or modify a signing key as part of this repository change. If any real transaction was sent outside this implementation, retain its signature and reconcile it through a separately reviewed process before removing its records.
