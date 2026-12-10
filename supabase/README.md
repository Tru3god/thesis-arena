# THESIS database architecture

## Current production routing

Production uses the independently owned Supabase project `srjausujcfoyoxypgbaj`.
[Current backend operations](../docs/live-backend.md) supersedes the historical
Lovable deployment instructions below. Do not deploy to the historical Lovable
project or restore a fixture/backup over live records.

This repository contains additive upgrade migrations plus an explicit
[guarded fresh-development snapshot](../docs/development-bootstrap.md). The snapshot
supplies the missing baseline and 39 schema upgrades, excluding production scheduling.
Seven isolated bootstrap tests pass; real Supabase service acceptance remains pending.
It does not register Supabase CLI migration history and is never a production restore.
The PGlite harness supplies test-only platform scaffolding, not real Auth/Storage.

Current grading and access behaviour is documented in
[CoinGecko verification](../docs/coingecko-verification-rollout.md),
[paid automatic settlement](../docs/paid-automatic-settlement.md), and
[release readiness](../docs/submission-readiness.md). Original publication and
proof records remain immutable; test archives are administrative metadata.

## Historical Stage B rollout notes

The sections below preserve the October 2026 design/rollout record. References
to Lovable as the active backend, management-access limitations, public-profile
eligibility and unimplemented adjudication describe that historical release,
not current production. Follow the current guides above for deployment.

## Existing schema and compatibility

The baseline fixture in `tests/fixtures/stage-b.sql` was reconstructed from the live column, constraint, trigger and RLS catalogs exported on 3 October 2026. It contains no production user records. Comments, votes, vote-count RPCs and Stage B author/immutability functions remain in place.

| Requested field          | Existing Stage B field | Compatibility                                                      |
| ------------------------ | ---------------------- | ------------------------------------------------------------------ |
| `theses.user_id`         | `author_id`            | Same UUID; both reference profiles                                 |
| `asset_name`             | `asset`                | Same text                                                          |
| `direction`              | `position`             | `bullish`/`bearish` maps to `Bullish`/`Bearish`                    |
| `time_horizon`           | `horizon`              | Same text                                                          |
| `target_price`           | `target`               | Numeric values are synchronized; legacy formatted text is retained |
| `evidence_url`           | `evidence`             | First link; the original array and all other links are retained    |
| `thesis_updates.user_id` | `author_id`            | Same UUID                                                          |
| `thesis_updates.content` | `body`                 | Same text                                                          |

Insert triggers support either naming convention and reject contradictory values. Legacy clients continue to work. Original-field backfills are avoided: only added columns receive derived values. Canonical fields and original Stage B fields remain immutable after publication. `status` is `published` or `resolved`; resolution updates from privileged processes synchronize it. No draft, editing or new resolution permissions are introduced.

`target_price` uses exact PostgreSQL `numeric`, not a floating-point type. Only plain nonnegative decimal legacy targets are parsed automatically. `$120k`, currency symbols, commas, prose and other ambiguous formats stay in `target` with a NULL numeric value. No price is guessed. Historical anonymous/demo theses retain NULL authors; authenticated publication requires the user's own non-NULL ID.

## Accounts and profiles

A private `auth.users` signup trigger creates one profile with a unique generated username and server timestamps. It uses user metadata only for a length-limited display name, never for authorization or claiming a username. Existing profiles are untouched. Missing profiles for existing accounts are added without overwriting anyone's username or biography.

Generated profiles have `onboarding_completed = false`. The auth page preserves the existing username-choice flow by updating that profile rather than inserting a duplicate. The database's existing unique constraint prevents claiming someone else's username. Older installations without the new column still support the old onboarding flow until the migration is applied.

New account references use `ON DELETE RESTRICT`: deleting an account/profile with historical records fails instead of silently erasing publications, comments or votes. Account deletion/anonymization requires a separate retention design. No automatic cascade deletes of historical data are added.

## Saved theses and security

`saved_theses` has a UUID primary key, validated profile/thesis foreign keys, a unique `(user_id, thesis_id)` constraint and indexes for owner/date and thesis lookups. Existing compatible saved-thesis records are reused. RLS lets users read, insert, update and delete only their own bookmarks, including an ownership `WITH CHECK` against reassignment. Visitors have no bookmark access.

All six public tables use RLS. Existing Stage B policies are preserved; restrictive guards further enforce public published reads, profile ownership, publication identity and author-only appended updates. API grants retain public reads, account/profile operations, append-only publication/comment/update writes and one mutable vote per user per thesis. TRUNCATE, TRIGGER and REFERENCES privileges are revoked from client roles. Vote-total RPCs return counts, not individual voters. Private signup/migration functions cannot be called by API roles. No service-role credentials are added to frontend code.

## Apply to Lovable Cloud

1. Inspect the current Cloud schema and take a database backup/export before deployment. Compare it with the exported Stage B fixture, including any changes made since the review.
2. Run `migrations/20261003190542_complete_thesis_architecture.sql` in THESIS's Cloud SQL editor as the database owner. The single transaction aborts if expected Stage B tables/triggers are missing, architecture columns already exist, existing bookmarks have an incompatible shape, foreign keys conflict, or records violate integrity. Do not bypass errors or delete conflicting rows; inspect the existing implementation/data and prepare a reviewed reconciliation.
3. Run `verify_architecture.sql` and retain its report. The verification is read-only and returns counts/catalog status, not personal records.
4. Deploy the companion application changes, then test a new signup, username selection, shared publication, comments, votes, saved-thesis API ownership and an author update with two real accounts. The catalog check cannot prove authentication redirects or the hosted application's full journey.

Merging this PR does **not** execute SQL against Lovable Cloud. Supabase management access to that project is unavailable through the current connector. The migration has not been applied there by Codex. Migration files are generated with the Supabase CLI, but this repository has no complete historical migration chain: do not reset an existing database or run the fixture in production. Re-running the upgrade intentionally stops instead of rewriting an already-installed architecture.

For a large production dataset, rehearse on a database clone, estimate the backfill/index duration and choose a maintenance window. The transactional upgrade uses a 5-second lock timeout and 120-second statement timeout. If those bounds are exceeded, it rolls back; adapt the rollout rather than disabling safety checks blindly.

## Verification in development

```sh
bun install --frozen-lockfile
bun run test:database
bun run test
bun run typecheck
bun run build
```

The database suite runs actual PostgreSQL statements in an isolated PGlite instance with a test `auth.users` table and `auth.uid()` implementation. It exercises migration/data preservation, real database constraints, triggers and RLS using `anon` and `authenticated` roles. It also covers existing saved-table reuse, rollback on orphaned accounts and refusal of an unrelated empty database. This does not emulate Supabase Auth's service or PostgREST; deployed verification remains necessary.

## Public profile release

The `/u/$username` route is public. `/profile` retains the account entry point and
browser-local demos. Public queries return only profile identity, avatar, biography
and join date; they never read Auth emails, JWTs or account metadata. Profile
editing authenticates the caller and updates only that account. PostgreSQL's
existing username constraint decides uniqueness atomically. A renamed username
changes its URL; old URLs are not reserved or redirected. Thesis cards resolve
current handles through profile IDs without modifying original author snapshots.

Published and saved feeds paginate by 20. Statistics are computed by
`thesis_profile_stats` over the full database record, using SECURITY INVOKER and
existing public thesis RLS. Demo records are excluded. Open means unresolved and
not past its deadline; unresolved expired theses are reported separately.
Accuracy is `correct / eligible * 100`, rounded to the nearest whole percent; it
is null (displayed as an em dash) with no eligible outcomes. Eligibility requires
non-demo resolved content, a positive numeric target, a deadline after publication,
invalidation criteria, a correct/incorrect outcome, a verification timestamp and
an HTTPS verification source. Void, unverified and unmeasurable records are
excluded. Existing free-text resolutions are never guessed or backfilled. A
trusted resolution process or database owner must supply verified metadata; the
profile editor cannot resolve or self-certify predictions. This release does not
introduce a market-price oracle or automatic prediction adjudication.

`thesis-avatars` is a public bucket (avatars are public information), limited to
2 MB JPG/PNG/WebP images. Uploads are decoded, resized to at most 512 pixels and
re-encoded as WebP, stripping metadata. Each upload uses a new UUID filename under
`<auth user UUID>/`. Storage listing, insert, update and delete policies require
both that folder and owner_id. Restrictive guards constrain pre-existing broad
policies for this bucket while preserving all other buckets. Public URL retrieval
uses Supabase's public-bucket serving path; visitors cannot list object metadata.
Old avatars are removed through the Storage API after profile changes succeed.
Failed/ambiguous responses retain an object unless a fresh read confirms it is
unused. Cleanup failures can leave an unused object for later owner/admin cleanup.

### Deploy public profiles on the existing Lovable Cloud backend

1. Export/backup as usual and run `supabase/inspect_profiles.sql`. Inspect any
   existing bucket/policies and resolution metadata before changing configuration.
2. Run the full `*_public_profiles.sql` migration in the **active THESIS Lovable
   Cloud SQL editor**. It adds columns and policies, creates or reuses an exactly
   matching avatar bucket, and aborts on conflicts rather than overwriting them.
   Do not rerun an applied migration or change the connected empty Supabase project.
3. Run `supabase/verify_profiles.sql` and retain its result.
4. Merge the companion profile PR once the database is ready. Confirm Lovable
   syncs it, then check `/u/<existing username>` signed out, owner editing, username
   collisions, avatar upload/replacement/removal and private saves with two users.
5. Publish through Lovable when the preview checks pass.

SQL/PGlite tests validate PostgreSQL policy semantics against a Storage metadata
fixture, including an existing overly broad policy. They do not replace real
Storage API upload/download tests on Lovable Cloud. No service-role credentials
are added, and no table or historical row is dropped, truncated or replaced.
