# Free, Premium and Super Thesis publishing

Apply the SQL to THESIS Lovable Cloud (`zeppwpskrwjknwoevgsc`). The preceding Inner Thesians migration must already be applied. Do not use the different standalone connected Supabase project.

1. Run the Raw contents of `supabase/check_protected_publishing.sql`. Every result must be true. Stop and inspect any false result.
2. Run `supabase/migrations/20261009091842_protected_thesis_publishing.sql` once.
3. Run `supabase/verify_protected_publishing.sql`. Every result must be true.
4. Merge/sync this frontend change. SQL before frontend prevents unavailable-column reads. No new secrets are required.
5. Run available database security advisors and inspect new findings.

## Acceptance checks

- An existing Free thesis still shows its original analysis, images, comments, updates and market/settlement features.
- New and restored private drafts retain Free/Premium/Super selection, preview and unlock price. Old drafts default to Free. Unfinished drafts do not require a valid price or completed preview.
- Publish Premium with a 40–500 character public preview, full reasoning, target, invalidation, evidence and up to ten images. The price is $0.10–$10,000 USDC, up to five decimal places, allowing an exact 90/10 split.
- The creator can read the full original and append private updates. Open the same page signed out or as another non-entitled account: only the preview appears, with a disabled Unlock thesis action and checkout explanation. Paid comments/updates are not visible through the public API. Public feed/profile/collection cards show the preview and correct type.
- Publish Super: no one-time price, no offer, a subscriber-only access explanation and disabled Subscribe action. Non-subscribers cannot read it.
- Verify headline-only QR sharing: the URL opens the same thesis; no full analysis is embedded in the QR, public metadata or share image.
- Invalid images, price and incomplete publication requests fail atomically. Retrying the same publication is idempotent; different content under that ID is rejected.
- Signing out hides protected content. Private queries are scoped to the viewer, client-only, not persisted and discarded when unused. Never insert fake membership periods or entitlements in production for testing.

## Security and limits of this phase

Existing thesis data is not rewritten. New metadata defaults old theses to Free. Protected originals reuse immutable `research_versions`, `version_content`, `research_access_types`, `research_offers` and lifetime entitlements. Paid image paths remain in the existing private thesis-images bucket and never appear on the public thesis row. A deferred constraint ensures that the public teaser and private original commit together.

A paid publication's headline, asset, ticker, direction, conviction, horizon, expiry, author, public preview and price are public. The analysis, target, invalidation, evidence, images, discussion and updates require the creator, active Inner Thesians or (for Premium only) the version's lifetime entitlement. Neither UI hiding nor a service-role content fetch is used for authorization. Restricted image links expire after 60 seconds; already-issued links remain usable until expiry, and material legitimately viewed/downloaded cannot be recalled. Membership checks are refreshed every 30 seconds and at subsequent access; cancellation/expiry denial is immediate in the database.

Subscription/one-time checkout is not enabled. Creators can publish protected research now and read it themselves; customers will receive real access only after the next verified-payments stage. Existing legitimate entitlements remain usable. No payment, signer permission or wallet change occurs.

Automatic settlement, original performance tracking and resolution controls remain available for Free theses. Paid publications do not support automatic settlement in this phase because the current resolution service uses public target criteria. Token info/chart links remain available through the public token identity. Protected original criteria are not silently exposed for compatibility. Later edition management for these new paid originals will be integrated separately; existing Free-thesis edition functionality remains available.

The image-policy change preserves the original shared restrictive guard for all non-thesis buckets. That guard does not itself grant access; another bucket still needs its own permissive policy. The thesis image permissive policy remains scoped to `bucket_id = 'thesis-images'`. The database tests prove that anonymous, owner and non-owner access to an unrelated private bucket is identical before and after this migration.
