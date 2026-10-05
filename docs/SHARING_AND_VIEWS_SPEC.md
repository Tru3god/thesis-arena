# THESIS: profile sharing and unique thesis views

Status: approved product requirements; implementation pending. This specification extends the existing application rather than replacing profiles, thesis engagement, or share cards.

## 1. Profile Sharing & Profile Cards

### Public URLs and compatibility

- Canonical public profile route: `/profile/{username}`. Build the full URL from the public site's origin and the profile owner's current, normalized username, for example `https://thesis.app/profile/tru3god` when that domain is configured for THESIS. Do not hardcode an unconfigured example domain.
- Preserve existing `/u/{username}` links, with compatible routing or redirects to the canonical profile. `/profile` remains the existing signed-in account destination. Implement the parameter route without nesting public profiles inside an authentication gate.
- Public profiles and their sharing controls are available without signing in. Use the existing shared public profile component for both account-owner and other-user views.
- Generate links and cards from the selected profile record, never from the viewer's session profile. After a username update, refetch the record and invalidate any generated card so subsequent links and cards use the current username.
- An already-downloaded card contains a fixed URL. Changing a username does not rewrite that image. Historical username redirects would require a separate alias/reservation policy and are not promised by this feature. Keep existing links compatible where their username still exists; do not silently reassign an old QR to a different person through a new redirect policy.

### Share Profile action

Every public profile provides:

1. **Copy Link:** copy the canonical public profile URL and show success feedback. If clipboard access fails, show the link with an accessible manual-copy option.
2. **Share:** open the device's native sharing interface with that profile's URL and public username. When native sharing is unavailable, offer Copy Link. A dismissed share sheet is not an application failure.
3. **Generate Profile Card:** generate a THESIS-branded image, display a preview, and provide Download Image and Share Image actions. Share a PNG file through the native interface only when file sharing is supported; otherwise offer download and URL sharing. Make errors recoverable and prevent concurrent duplicate generation.

### Card contents and hierarchy

The card represents the profile owner and contains, in this order:

1. Public profile picture (PFP), with the existing initials/avatar fallback when absent or unavailable.
2. **@username**.
3. Public bio; gracefully handle an empty bio and constrain long text without overlapping the QR. The full bio remains available on the profile page.
4. QR code.
5. **Scan to view profile**.

Use THESIS's black/off-white editorial branding, clear typography and a mobile-friendly preview. Keep the QR black on a white quiet zone in either app colour mode. Encode only the full canonical profile URL, not the raw username, bio, user ID or profile JSON. Reuse the thesis-card QR generation approach and generate locally without a third-party QR endpoint.

Render the avatar through an export-safe image-loading path. Avoid tainting the canvas with an uncontrolled cross-origin image; validate any server image-fetch route against approved Storage origins rather than allowing arbitrary URL fetching. If the image fails, generate with the avatar fallback and explain that choice instead of failing the whole card. Include only existing public profile fields, never email, saved theses or private account information.

### Acceptance criteria

- The owner and any other viewer can copy/share the same current public profile URL.
- Native share, copy fallback, image download and unsupported-file-sharing fallback work on mobile and desktop.
- The downloaded PNG contains the selected owner's PFP/fallback, username, bio and scan caption.
- An independent QR decoder reads the exact canonical URL from the exported image; opening it resolves the correct public profile without login.
- Regenerating after a username change uses the new username and URL. The limitation for previously downloaded cards is explained above.
- Existing profile editing, follows, follower/following lists, `/u/...` links and private Saved Theses access remain usable.

## 2. Unique Thesis View Tracking

### Counting rules

- Record a view when an actual public thesis detail page successfully loads and displays its published record. Include publicly readable resolved theses. Do not count feed/card impressions, route prefetches, loading screens, missing/private theses, sample records or browser-local demos.
- Deduplicate for the lifetime of the thesis by `(thesis_id, viewer_id)`. Refreshes, repeated visits, polling and concurrent requests from the same identity must not increase the count.
- Signed-in viewer: derive `viewer_id` from the verified Supabase Auth user ID on the trusted write path. Do not trust a user ID supplied by frontend code.
- Signed-out viewer: generate a random UUID once and retain it under a dedicated browser storage key. Reuse it on future visits and across tabs. Resolve identity after session initialization; do not register an anonymous view during a still-pending signed-in session.
- If persistent browser storage is unavailable, reuse an in-memory UUID for the tab session. Persistence across later browser sessions cannot be guaranteed in that case.
- Clearing storage or using another browser/device creates another anonymous identity. Signing in after an anonymous visit changes the viewer ID to the account's ID and can count once under each identity. Do not claim exact unique-human analytics or silently merge these records. Account IDs deduplicate across devices; anonymous IDs identify browser storage, not verified people.

### Additive database model

Inspect the deployed schema before implementation. Reuse any compatible existing view-tracking structure and preserve records. If absent, add `thesis_views` with the following logical columns:

| Column | Type and requirement |
| --- | --- |
| `id` | UUID primary key, server-generated default |
| `thesis_id` | UUID, required foreign key to the existing `theses.id` |
| `viewer_id` | UUID, required persistent viewer identity |
| `created_at` | Timestamp with time zone, required server-generated default |

`created_at` is the first-view timestamp and corresponds to the requested `viewed_at` event. It is not overwritten on repeat visits. Add `UNIQUE(thesis_id, viewer_id)` and an index supporting aggregation by `thesis_id`; the unique index's leading `thesis_id` may already satisfy that need, so avoid redundant indexes without query evidence. Preserve existing tables and their author aliases rather than recreating `users` or `theses` from the illustrative model. `viewer_id` must not have an unconditional `auth.users` foreign key because anonymous UUIDs are valid.

Use an atomic insert with conflict ignored, then return/read the real aggregate. Do not use a client read-then-increment sequence. Start existing theses at zero tracked views; do not invent historical counts. Visits are engagement events, not updates to the immutable original thesis content.

### Security and privacy

- Enable RLS and explicit least-privilege grants. Raw viewer IDs and event rows are private; expose only aggregate counts to public visitors. Neither thesis authors nor other ordinary users receive lists of viewer identities through this feature.
- Use a controlled write API/function. Verify that the thesis is a real publicly readable publication before recording. Bind authenticated writes to verified `auth.uid()`/server identity; validate anonymous UUIDs and restrict writes to inserting one event, with no client update, delete or timestamp override.
- If privileged database code is necessary, explicitly constrain its permissions, search path and public-thesis/identity validation. Do not add blanket bypass policies or unrestricted SECURITY DEFINER access. Never expose service-role credentials in frontend code.
- Anonymous identity alone is not proof of a real visitor. Include bounded requests and abuse/rate controls; do not advertise that the unique constraint prevents bots or storage resets. Do not introduce IP fingerprinting or public visitor-history exposure.
- Views do not affect prediction accuracy, resolution, voting eligibility or the one-vote-per-user rule.

### UI and read/write integration

- Add a real `viewCount` to the shared public thesis DTO/read path. Fetch aggregates in batches for feeds, profile feeds, discovery and related cards, avoiding one database query per card. Reuse the common card component to cover public display surfaces.
- On the thesis detail page, register the resolved viewer ID once per thesis/identity, including when opening through a QR link. A failed request can retry with the same identity; the database constraint makes retries idempotent.
- Display localized counts such as **1,284 views** beside existing reactions and comments. Preserve the current agree/disagree design; do not rename those reactions to fabricated likes.
- Successful registration invalidates affected count/feed/detail queries. Use the existing visibility/focus refresh strategy to refresh other viewers' counts without a full page reload.
- Distinguish an actual zero from an unavailable count. View-tracking failure must not block reading a thesis; avoid intrusive alerts for background analytics. Do not show guessed counts on errors or attach shared view analytics to local demos.

### Acceptance criteria

- Viewer A opens thesis X repeatedly, refreshes, and sends concurrent duplicate requests: the count remains one. Viewer B opens X: the count becomes two.
- The same viewer can count once on each of two different theses.
- Authenticated viewers cannot submit a different account ID as their identity. Public callers cannot list events, alter timestamps, delete events or record views on nonpublic/demo theses.
- Anonymous visits reuse the stored UUID across reloads and tabs. Signed-in visits use the verified account ID; login transitions follow the explicit counting rule above.
- Counts on cards and detail come from persisted records and refresh after registration. Missing/error states never display fake numbers.
- Test real database grants/RLS and atomic deduplication, browser identity lifecycle, batched aggregate reads, and failure behavior. Preserve publishing, bookmarks, votes, comments, follows, immutable originals and settlement.

## Implementation order

1. Add canonical public-profile routing and the shared profile actions, keeping existing routes compatible.
2. Add the preview/export image renderer and verify downloaded profile QR decoding, avatar fallback and owner correctness.
3. Inspect the connected Lovable database and add/reuse the view table through an additive migration; test identity validation, privacy and concurrency before rollout.
4. Integrate detail-page registration and batched public counts across shared cards, verify browser sessions, then run the existing application/database checks.

These features are separate deliverables and should remain separately reviewable. This document adds requirements only; it does not deploy routes, create database objects or activate analytics.
