# THESIS database architecture

This is an **additive Stage B upgrade**, not a replacement backend. The application's active backend is Lovable Cloud project `zeppwpskrwjknwoevgsc`. The separately connected Supabase project `srjausujcfoyoxypgbaj` is not this database. Do not apply the upgrade to that unrelated project or point the app at it.

## Existing schema and compatibility

The baseline fixture in `tests/fixtures/stage-b.sql` was reconstructed from the live column, constraint, trigger and RLS catalogs exported on 3 October 2026. It contains no production user records. Comments, votes, vote-count RPCs and Stage B author/immutability functions remain in place.

| Requested field | Existing Stage B field | Compatibility |
| --- | --- | --- |
| `theses.user_id` | `author_id` | Same UUID; both reference profiles |
| `asset_name` | `asset` | Same text |
| `direction` | `position` | `bullish`/`bearish` maps to `Bullish`/`Bearish` |
| `time_horizon` | `horizon` | Same text |
| `target_price` | `target` | Numeric values are synchronized; legacy formatted text is retained |
| `evidence_url` | `evidence` | First link; the original array and all other links are retained |
| `thesis_updates.user_id` | `author_id` | Same UUID |
| `thesis_updates.content` | `body` | Same text |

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
