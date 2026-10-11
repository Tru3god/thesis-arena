# Research Hub: private drafts first

This increment adds a `/research` page, shared navigation, owner-only commission and bounty drafts, intended winner counts (1–50), judging criteria, deadlines, result visibility and exact USDC reward proposals. It preserves profiles, published theses, wallets, subscriptions, tips and existing payment records.

**It does not implement funded publication, applications/submissions, judging, payout, refunds or disputes.** Browse and My submissions show honest empty states. No demo listings or financial records are inserted. The draft table cannot represent an open or funded request, including through a direct API call. Saving a budget is not funding it.

## Apply safely

1. Use the existing THESIS **Lovable Cloud** backend, project `zeppwpskrwjknwoevgsc`. The separately connected Supabase project is not this backend. Do not run the migration there.
2. Run `supabase/check_research_hub.sql` first. Confirm `profiles_exists` and `draft_table_available` are true. Inspect any bounty/commission/research-request tables reported. If an existing implementation is present, stop and adapt this migration to it rather than creating a parallel system.
3. Apply `supabase/migrations/20261011002048_research_hub_drafts.sql`. It adds one new table, an owner/recent index, owner-only RLS, restricted column grants and a trigger. It fails if that table already exists; it does not overwrite it. No existing tables are dropped, truncated or changed.
4. Run `supabase/verify_research_hub.sql`. Every boolean should be true; four owner policies and the draft constraints should be present.
5. Publish/sync the application after the database is ready. No new secrets are needed for this draft phase.
6. Sign in as two different accounts. Each can create/edit/delete only their own drafts. Confirm commission researcher count is one, bounty counts may be greater than one, stale edits require reload, and no funds move. Public visitors cannot retrieve drafts.

The draft budget is limited to 1–1,000,000 USDC. Deadlines must be future dates within two years. Browser inputs display local time; timestamps are stored with timezone. Database timestamps and revisions are server-generated. The preview inherits the existing 90% researcher / 10% THESIS research split; confirm its applicability to bounty funding before enabling money movement. Rewards divide the researcher pool equally between the declared slots; micro-USDC remainders go to the first slots. Custom ranked allocations can be added before funding if needed. Nothing in this phase creates a payment obligation.

## Secured funding: required next increment

The inspected repo has a disabled escrow accounting foundation, not a deployed Solana escrow program or Base escrow contract. Existing tips/purchases transfer funds directly and cannot secure a bounty. The old `settle_escrow_receipt` is edition-purchase specific and must not be used to invent bounty funding or entitlements.

Start with Solana USDC, using the existing Privy wallet and verified wallet association. Add Base only after equivalent contract guarantees exist. Required implementation:

1. Develop a real escrow program, with isolated per-request vaults, pinned USDC mint, on-chain host identity, unique request ID, committed terms hash, exact amount, deadline and winner-slot allocations. Deposits must lock funds; a database flag or wallet balance is not escrow. Do not use the platform treasury as the holding wallet.
2. Define the commission acceptance, selection, review, cancellation, under-filled bounty, refund and dispute rules before deployment. The host may not withdraw committed funds arbitrarily or award themselves. Decide who can adjudicate disputes and what happens if the host never reviews work. Publish these rules before people start work.
3. Test on devnet with test assets, review the program independently, then arrange an actual production deployment. Pin and verify program/deployment identity, authority and upgrade controls. No real deposit should be solicited before this review.
4. Add separate request, submission, funding receipt, award and refund records through additive migrations. Immutable published terms must include the intended winner count and per-slot amounts. Add unique request/researcher participation and chain transaction/event constraints. Keep submissions private to researcher/host unless agreed for publication; public/private result ownership and publication rights must be explicit.
5. Prepare transactions server-side and verify finalized chain instructions, mint, vault, amount, payer, exact terms and deployed program. Retry safely and reject replayed or mismatched receipts. Only a verified finalized escrow deposit may open a request; insufficient or pending deposits remain unavailable. Include reconciliation for delayed provider responses.
6. Select up to the declared number of distinct eligible winners. The award plan must sum to no more than the reserved pool and map to the frozen slots. Acquire a database row lock for each transition; reserve all slots atomically; enforce replay protection on chain as well. Never allow the same slot or submission to be paid twice. Do not label an award paid until settlement is verified.
7. Return unawarded funds only under the published refund/dispute rules, after the review period. Refunds and fees must conserve every atomic USDC unit and cannot consume already awarded or pending funds. Freeze disputed allocations. The confirmed 90/10 payment policy needs an explicit bounty fee/refund treatment before the contract commits it.
8. Enable Browse filters (type/topic/reward/deadline), public host identity, proposals/submissions, judging, status timeline, earnings and notifications only once the corresponding real flows are present. Link public completed work to its researcher's portfolio.

## Verification

`node scripts/test-research-hub-database.mjs` uses an isolated PGlite database with the existing Stage B fixture. It checks grants/RLS, privacy, author impersonation, invalid deadlines/budgets, commission/winner limits, duplicate IDs, concurrent-edit revisions and blocked funding claims. `src/lib/research-hub-input.test.ts` checks exact reward conservation and input tampering. These checks do not prove a deployed escrow exists or validate live money movement.
