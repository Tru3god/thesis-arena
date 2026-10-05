# Profile sharing and unique views rollout

These are two additive releases. Profile sharing has no new database dependency.
Existing `/u/{username}` links and the signed-in `/profile` account page continue to work.
Shared links and newly generated profile cards use `/profile/{current_username}` on
THESIS’s current origin. QR codes contain only the full URL. A username change
updates new cards; an already downloaded card still contains its previous URL.

## Profile sharing

Merge the profile-sharing PR, wait for Lovable to sync, then check both your profile
and another user's profile while signed out and signed in:

- Copy link opens the selected owner's `/profile/{username}` page.
- Share opens native sharing where supported; elsewhere it copies the link or
  shows a selectable link when clipboard access is blocked.
- Generate profile card, download PNG and scan it. Check PFP, @username and bio.
- On devices supporting file sharing, Share image opens the native sheet.
- Rename a profile and regenerate: the new QR must contain the new profile URL.
- Confirm `/u/{username}` and `/profile` still work, and private saves stay private.

The card loads only a validated avatar from THESIS’s existing public avatar bucket
with CORS enabled. Failed/blocked avatar loads use the owner's initial and show
feedback. No arbitrary image proxy or new storage bucket is introduced.

## Unique thesis views

1. In the **active THESIS Lovable Cloud** SQL editor (project
   `zeppwpskrwjknwoevgsc`), run `supabase/inspect_thesis_views.sql` first. Review the
   existing tables, policies, functions and schema. The connected separate empty
   Supabase project is not this application's database. Do not apply this there.
2. If analytics objects already exist, inspect them before continuing. The
   migration intentionally aborts on a collision; it does not overwrite an
   existing implementation. Keep your normal database backup/export.
3. Run the entire `supabase/migrations/20261005115951_unique_thesis_views.sql` once.
   It creates a private relationship table, bounded RPCs and an internal helper
   schema. It does not update, drop, truncate or rebuild existing Stage B tables.
   Keep `thesis_analytics` **out of exposed Data API schemas**.
4. Run `supabase/verify_thesis_views.sql`. Security flags should all be true;
   deduplication smoke tests roll back automatically and leave no fabricated views.
5. Merge the unique-view PR and wait for Lovable sync. Its feeds remain readable
   before migration deployment, showing “Views unavailable” rather than invented
   zeros when analytics cannot be loaded.
6. Open a real thesis signed out: count increases once. Reopen/reload/switch tabs
   with the same browser storage: count stays unchanged. Open it in a different
   browser or account: one additional count. Signed-in repeat opens stay unchanged.
   Check detail, homepage, ticker search, public profiles and private saved feeds.
   Counts refresh after writes and existing periodic query refreshes.
7. Check local demos/sample theses have no live counters. Loading, not-found and
   feed-card impressions must not record views. Confirm normal votes, comments,
   updates and saves still work. Publish through Lovable after preview checks.

### Data and privacy

`public.thesis_views` stores UUID primary key, thesis UUID, viewer UUID and a
server-generated timestamp with `UNIQUE(thesis_id, viewer_id)`. RLS is enabled,
with no public row policies and all direct anon/authenticated table privileges
revoked. The only public APIs record a constrained open or return aggregate counts
for at most 100 published, non-demo thesis IDs. Signed-in identity comes from the
JWT; supplying another account's UUID is rejected. Anonymous IDs must be random
v4 UUIDs and cannot be an existing Auth user ID. No service-role key is added to
frontend code.

The atomic insert preserves first timestamps; a per-viewer transaction lock also
limits new distinct thesis views to 30 per minute. Database errors do not block
reading. This is browser-ID deduplication, **not a verified count of humans or a
bot-proof measurement**: resetting storage, using another device, or moving from
anonymous to authenticated creates another identity. Anonymous callers can invent
IDs; the per-ID limit is not an IP limit. Stronger abuse protection can later be
added at the API gateway without changing the deduplication model. Storage-blocked
browsers use a tab-memory fallback. No IP addresses or user-agent fingerprints are
stored. Counts start at zero on deployment; historical traffic is not invented.

### Verification performed in development

Unit tests cover QR decoding from painted exports, canonical profile URL ownership,
copy fallback, auth readiness, stable anonymous IDs, RPC errors, sample exclusion,
and real zero/unavailable count distinctions. PGlite tests exercise the SQL with
Stage B fixtures plus the existing architecture migration: preservation, dedup,
original timestamps, raw-row permissions, impersonation rejection, bounded public
counts and per-ID limits. Existing app/database regression suites, type checking,
lint and production build are required. These do not substitute for the live
Lovable SQL preflight and device/native-sharing checks above.
