# Creator net earnings rollout

Apply `supabase/migrations/20261010015209_creator_net_earnings.sql` once in the existing THESIS Lovable Cloud database (`zeppwpskrwjknwoevgsc`). Run `supabase/verify_creator_net_earnings.sql`; all six values should be true. Merge and deploy the app update afterward.

The migration adds two read-only functions and an index for creator subscription history. It does not change table contents, existing receipts, access policies, payment execution or renewal charging settings. The private lookup binds every source to `auth.uid()`; its public wrapper takes only a filter and page, never a creator ID. No private renewal tables become readable.

The owner-only Earnings page and profile earnings metric now count confirmed direct USDC tips, Premium Thesis purchases, initial subscription payments and confirmed monthly renewal receipts. Pending, failed and uncertain payments are excluded. Initial subscription payments and renewal attempts come from distinct records and are counted once. Cancelled membership does not remove historical confirmed earnings.

Only creator net amounts are returned or rendered; gross payments and platform fees do not appear. Each history entry links to its public Solana transaction. History uses twenty rows per page with one lookahead row. Totals cover all confirmed records regardless of the selected history filter. Values remain exact atomic-unit strings until display formatting.

These are historical funds received directly in the creator wallet, not current spendable balances or a withdrawable platform balance. Legacy escrow receipts are not included: their amounts are creator payables held in escrow, not confirmed direct wallet income. No new earnings are invented for older unpaid offers or entitlements.

Test with two accounts: each must see only its own earnings, confirm the net amount against the finalized transaction, switch source filters and pages, and confirm an RPC failure shows Unavailable/retry rather than a fabricated zero. Real zero is shown only after a successful empty database response.

The connected Supabase tool cannot access the Lovable Cloud project; live verification and advisors must be run there. Local tests validate ownership, grants, net totals and finalized-only inclusion. No live funds are moved by this rollout.
