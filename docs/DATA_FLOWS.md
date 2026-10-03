# Production data flows

The application uses the Supabase project configured by Lovable Cloud. The separately connected personal Supabase project is not the THESIS database. This change reuses the verified Stage B schema, existing primary keys, RLS, indexes and saved-thesis uniqueness constraint; no SQL migration or data rewrite is required.

## Reads

- Home and Explore query published/resolved, non-demo theses from the database, sorted by `created_at DESC, id DESC`. Each page requests 21 rows and displays 20; the extra row determines whether Next is available. Position, exact ticker and Explore text search are applied before pagination in PostgreSQL. Text search treats underscores literally and rejects PostgREST expression syntax.
- Author usernames, current display names and avatars come from public profile records. The original publication identity snapshots stay unchanged in the database. Votes come from the aggregate RPC; comment/update counts come from database relation counts.
- Detail loads a thesis by UUID or slug, associated comments/updates, vote counts, author profile and related non-demo theses. Loading, errors and not-found states remain distinct.
- Profiles retain their existing paged publication feed and verified statistics RPC. Saved theses remain an owner-only account tab, with owner-keyed cache entries and RLS.
- Samples are available only in the explicit `/demos` sandbox. Existing browser-local demos and interactions remain available; database sample rows are preserved and excluded from the community feed and related publications.

## Writes and consistency

- Publication uses the verified authenticated principal and RLS. The form keeps one publication UUID across retries. The database primary key prevents concurrent duplicate inserts; the server recovers the original result after a duplicate-key response. A reused attempt cannot overwrite original content. Server/database timestamps and identity triggers remain authoritative.
- Comments and author updates retain attempt UUIDs across retries and use insert-on-conflict-do-nothing, preserving append-only content. Votes retain one `(thesis_id,user_id)` row and can change sides or be removed.
- Every real thesis card and detail page has a save toggle. Saves use the existing `(user_id,thesis_id)` uniqueness constraint; removals restrict both the current user and thesis. Shared save controls and private feeds refresh together.
- Successful writes invalidate every affected query prefix, including profile statistics, saved feeds and discovery. Public queries refresh every 30 seconds while visible and on focus/reconnection. This does not depend on enabling a Realtime publication. The periodic interval is not a promise of push delivery.
- No service-role credentials, production fixtures or fabricated activity are introduced. Errors never substitute sample data for a failed database read.

## Verification

Run `npm run typecheck`, lint changed TypeScript, `npm run test`, `npm run test:database`, and `npm run build`. The database suite covers RLS, immutable content, account ownership, retry-safe inserts, stable feed pagination beyond 60 records, storage permissions and social relations using the Stage B fixture.

After merge and Lovable sync, verify home/Explore filtering and pagination, publication/retry and redirect, bookmark toggles on cards/detail, the private Saved Theses tab, and username links. Use a second account to check that saved records remain private and public counts refresh. Existing voting, profile editing, follows and browser-local demos should remain usable.
