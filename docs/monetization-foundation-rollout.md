# Step 2A rollout: protected research editions

This PR prepares the database foundation. It does not turn on paid checkout, earnings, withdrawals or a premium UI. Do not insert real access records until a separate verified-payment workflow is approved. Existing public publications remain unchanged.

## Before applying SQL

Use the existing THESIS Lovable Cloud project **zeppwpskrwjknwoevgsc**, not a different personal Supabase project. The available connector cannot administer this project, so no live migration was applied while preparing the PR.

The code checkpoint is `checkpoint/thesis-before-monetization-2026-10-05`. It is a code checkpoint, not a database or Storage backup. Confirm the actual Cloud database recovery mechanism and separately preserve Storage files before live rollout. Do not assume an SQL export backs up image bytes. This recovery coverage has not been verified by Codex.

Open `supabase/check_monetization_foundation.sql` in GitHub, click **Raw**, copy its complete contents into the THESIS Cloud SQL editor, and run it. All boolean columns must be true. Stop on false or NULL; send the results for inspection. Also confirm the database definition of the four legacy author/vote functions only references fully qualified tables (as in the audit), and that `thesis_commerce` is absent from Data API exposed schemas. The SQL check cannot inspect every project API setting or prove backup availability.

## Apply and verify

After the PR is approved/merged and recovery is confirmed, open `supabase/migrations/20261005140414_monetization_foundation.sql`, click **Raw**, copy the entire file, and run it once. The transaction adds objects and hardens the existing author/vote function search paths and featured-thesis read policy. It does not drop, truncate, rebuild or overwrite existing tables/data. Conflict checks abort if monetization objects or its bucket already exist; inspect those implementations rather than deleting them. Re-running after a successful application intentionally reports a conflict.

Then run the complete `supabase/verify_monetization_foundation.sql`. All results should be true. Run the project's Security Advisor on this actual project and review any findings. The old public author/vote SECDEF routines are existing compatibility functions, now with empty search paths and explicit grants; new privileged monetization routines live in the nonexposed schema. Trigger functions have no client execution grants. Existing vote counts remain public.

Smoke-test existing publishing, profiles, featured theses, voting and image viewing in the app. There is intentionally no new premium button yet. A fresh database test can be run with `npm run test:database`; it includes real PostgreSQL role/RLS scenarios in an isolated PGlite database, never your production records. Tests use a synthetic backend grant only in that isolated database.

## API contract for later dashboard work

Use the normal authenticated Supabase client. Do not put service-role keys in the browser.

- `create_research_version(_id, _thesis_id, _summary, _content, _images)` creates an immutable edition of the caller's own published, non-demo thesis. Reuse the same request UUID and identical fields on a retry. A changed payload requires a new UUID. Content is 40–50,000 characters; public change summary is at most 1,000 characters. Up to ten unique uploaded image paths are accepted.
- `create_research_offer(_id, _version_id, _description, _asset_id, _amount_atomic)` creates an immutable metadata record. Description is 1–1,000 characters. The asset comes from `research_payment_assets()`. Send atomic units as an integer string, not a decimal or exponent.
- `read_research_version(_version_id)` checks the caller's creator/entitlement access, returning only that edition's private content and image paths. Keep premium data out of public SSR/HTML, persisted caches and public thesis fields. Clear private queries on logout/account changes when implementing the UI.
- `grant_research_update(_version_id, _from_version_id)` explicitly extends access for existing buyers of the selected older edition of the same research. It returns the number of new grants; retries return zero for grants already made. It cannot grant someone without older access.
- Public `research_versions` is the update-history metadata source. Offers and versions are not themselves evidence that a buyer paid.

Upload PNG files with the Storage API to `research-premium-images`, path `{creator UUID}/{edition request UUID}/{new file UUID}.png`, maximum 5 MiB per image. Use fresh names and `upsert:false`; validate/decode image bytes server-side before the eventual dashboard upload flow, as in existing free analysis uploads. Do not write Storage object metadata through application SQL. Database checks verify ownership, path, registered MIME and size; Storage metadata alone does not prove decoded image safety. No client can replace/delete an uploaded premium image. Failed/abandoned uploads require a later carefully scoped backend cleanup job; none is installed here. Never remove files referenced by any immutable edition.

Create signed image URLs using the authenticated buyer's Storage client only after access checks. Use a short expiry (for example 300 seconds), do not persist/publicly cache signed URLs, and never use public bucket URLs. Signed URLs remain transferable until expiry; purchased content cannot be made immune to buyer redistribution.

No payment secrets, wallet provider keys, schedules, payment verification calls or financial seed records are needed for this stage. Restrictive Storage guards protect the new bucket even if unrelated permissive policies exist. The existing avatar/free-thesis buckets keep their current behavior.

## If verification fails

Stop rollout and preserve the error/result. Do not delete editions, entitlements, existing publications or Storage buckets to retry. A failed migration rolls back its SQL transaction. A successfully applied migration requires a reviewed forward repair or a confirmed recovery procedure; this PR supplies no destructive down migration.
