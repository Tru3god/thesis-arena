# Step 2B.1: escrow accounting rollout

This is the accounting foundation for the selected on-chain escrow model. It does **not** deploy Solana/Base contracts, verify live payments, enable checkout, expose earnings in the UI, or move funds. No production financial records or deployment placeholders are inserted.

After this PR is approved and merged:

1. Use the existing THESIS Lovable Cloud project `zeppwpskrwjknwoevgsc`. Confirm database and Storage recovery coverage; a GitHub checkpoint is not a data backup.
2. Open `supabase/check_escrow_accounting.sql` in GitHub, click **Raw**, and run its entire contents in THESIS Cloud's SQL editor. Every boolean must be true. False/NULL means stop and inspect.
3. Open `supabase/migrations/20261005145458_escrow_accounting_foundation.sql`, click **Raw**, and run the entire transaction once. Conflicting existing objects abort rather than overwrite them. Previously issued lifetime access and public publications are preserved.
4. Run `supabase/verify_escrow_accounting.sql`. Every boolean must be true. In particular, `live_ingestion_disabled` and `no_seed_financial_activity` must be true. These two checks intentionally describe the initial rollout, not the future state after audited live activation.
5. Smoke-test free publishing, votes, profiles, existing image viewing and bookmarks. Run the actual project's Security Advisor and review results; connector access to this Cloud project is still unavailable here.

The change revokes direct service-role INSERT on `research_entitlements` and replaces future paid grants with a single atomic settlement function. Existing creator update grants use their own guarded function and continue working. No deployed payment worker currently depends on the revoked grant. If you have added an external provisioning integration since the audit, inspect it before rollout rather than restoring unrestricted inserts.

The service-role-only settlement API must be called **only after a future real chain verifier validates the exact audited escrow receipt**. Passing syntactically valid hashes into it is not verification. Do not enable deployments, insert test financial rows into production, connect it to a client-forwarding endpoint or put service-role keys in frontend code. Wallet and on-chain checkout implementation have since been removed; see `docs/wallet-removal.md`. Do not activate this historical foundation as a payment service.

Local verification: `npm run test:database`, `npm test`, `npm run typecheck`, changed TypeScript lint and production build. The database suite uses PGlite and synthetic program/transaction identifiers only in its isolated fixture; those are not deployable contracts or genuine chain confirmations.

If SQL fails, preserve the exact error. Failed migration transactions roll back. Do not drop tables, delete access records, edit financial entries or reset existing functionality to retry. A successful migration needs a reviewed forward repair or confirmed recovery procedure if a later defect is found.
