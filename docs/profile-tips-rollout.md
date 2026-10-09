# Profile tips and private tips dashboard

This extends the existing Solana USDC tip receipts. Existing thesis tips, signatures, fingerprints, fees, wallet setup, and confirmation/verification flows stay intact. A receipt with no thesis ID represents a direct profile tip. Both use the existing 90% creator / 10% THESIS split.

## Apply once to the existing THESIS Lovable Cloud database

The actual THESIS project is `zeppwpskrwjknwoevgsc`; the connected standalone Supabase project is different. Do not apply this migration there.

After merge, open `supabase/migrations/20261009033404_profile_tips_dashboard.sql` on GitHub, click Raw, copy the entire file into the THESIS Cloud SQL editor, and run it once. It makes the existing thesis reference optional, updates the existing guard to enforce authorship when a thesis is supplied, and adds an invoker-rights dashboard function. No working tables or existing records are deleted, recreated, or overwritten. Existing foreign keys, wallet ownership checks, immutable receipts, signature uniqueness, participant RLS and write denial remain in effect.

Run `supabase/verify_profile_tips.sql`; every boolean must be true. Run the existing Security Advisor in the actual Cloud project. There are no new secrets, providers, scheduled jobs or signing credentials.

## Check in the app

1. From a different account, open a public profile and choose Tip USDC beside Share Profile. Review the recipient and split, then explicitly approve a small tip. Verify both finalized transfers on the explorer. Self-tipping is blocked; users whose wallets are not initialized receive a useful message.
2. On your own profile select Tips · Private, or View earnings in Overview. Check sent and received tabs, total net earnings, totals sent, pagination and transaction links. Only confirmed records count; zero is shown only after a successful database response.
3. Verify old thesis tips still appear and new thesis tips still work. A profile tip displays Profile tip rather than a fabricated thesis association.
4. Sign out or switch accounts. The private tab must disappear or load only the new owner's data. Other profiles never expose the owner's tips or earnings. Database RLS and the invoker function prevent reading another user's records even with a direct API call.

The dashboard refreshes every 30 seconds, on demand, and after confirmation in the current account. Wallet cash balance is the value of current holdings; tip earnings are historical confirmed net receipts and do not imply an additional withdrawable balance. No new withdrawal or monetization features are included.

Local automated checks exercise profile-tip receipts, preservation of old records, confirmed-only exact totals, participant privacy, unauthorized access, immutable terms and existing financial protections. Live profile tips and actual Cloud advisors still need verification after applying the migration.
