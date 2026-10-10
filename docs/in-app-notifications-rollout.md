# In-app notifications rollout

Apply `supabase/migrations/20261010020753_in_app_notifications.sql` once in the existing THESIS Lovable Cloud database (`zeppwpskrwjknwoevgsc`). Run `supabase/verify_in_app_notifications.sql`; all eight results must be true. Then merge/deploy and open the header bell with two test accounts.

This adds a private-to-recipient notification table, read/mark-read RPCs and additive event triggers. Existing data and payment functions are preserved. No notification backfill, fake activity, email, push, wallet signing or new charging schedule is introduced.

Future confirmed tips and direct research payments generate recipient notifications atomically with their recorded status transition. Monthly renewals generate confirmed payment messages or a subscriber attention message for a finalized failure/preflight/provider issue; uncertain submissions are not described as safely failed or retried. Confirmed settlement marks the earlier attention notice read while keeping its history. Successful renewals never reactivate cancelled access. Creator amounts are net USDC only.

Publication notifies active Inner Thesians who have a current paid period. Followers, expired subscribers, cancelled subscriptions and demos do not produce subscriber publication alerts. Each recipient/event key is unique, so replay does not duplicate notices. Headlines are public previews, never protected reasoning or images. No payer addresses, signatures, secrets or financial gross amounts appear in notification payloads.

Records are owner-readable with RLS. Clients can only mark their own notifications read; the database sets read timestamps. Content/recipient changes, insert/delete and resetting read state are denied. Service-role direct notification writes are also denied; event triggers are the sole producer. Historical read records remain retained.

The bell refreshes every 30 seconds, on focus/open and after marking read. History uses 20 rows per page with one lookahead, All/Unread filters, explicit marking and error/retry states. Mark page read affects only currently displayed rows, so newly arriving notifications are not accidentally acknowledged. It remains usable on mobile and in both themes.

Financial events are generated from finalized database receipts, not frontend clicks or provider responses. A subscription confirmation indicates payment confirmation; the normal membership/access workflow remains authoritative. A payment already in flight can be confirmed after cancellation without restoring membership. Legacy escrow receipts are not treated as direct settled income.

Live database access is unavailable through the current Supabase connection. Run live verification and security advisors in the actual Lovable Cloud project. Test one real confirmed event, verify only recipients see it and repeated reconciliation does not duplicate it; mark read, refresh and switch accounts to verify privacy. Keep automatic renewals disabled until their separate rollout is complete.
