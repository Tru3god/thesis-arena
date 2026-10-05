# Research dashboard rollout

Apply the database migration before merging the app PR. Use the existing THESIS **Lovable Cloud** database (project `zeppwpskrwjknwoevgsc`), not another connected Supabase project. No new secrets, Edge Functions, storage buckets, cron jobs or API exposure settings are needed.

1. Open `supabase/check_research_dashboard.sql` from this PR in GitHub, choose **Raw**, copy its contents into Lovable Cloud → Database → SQL editor, and run it. Every boolean should be `true`. If any is false, stop and inspect the current schema; do not delete existing objects to make the checks pass.
2. Open `supabase/migrations/20261005124128_research_dashboard.sql` → **Raw**. Copy the entire file, including `BEGIN` and `COMMIT`, into the same SQL editor and run it once. It adds four tables and one nullable profile field, and preserves existing data. Name collisions abort the transaction. An interrupted or failed migration must be investigated before retrying.
3. Run `supabase/verify_research_dashboard.sql`. Every boolean should be `true`. Keep `thesis_analytics` out of the exposed API schemas, as configured for unique views.
4. Merge the app PR and allow Lovable to sync. Check your profile on desktop and mobile, in light and dark modes.

## Account checks

- Edit your profile research label, then share the profile and generate its existing QR card. Existing username URLs and profile sharing continue to work.
- Feature one of your published theses; selecting another replaces it. Another author's thesis cannot be featured as your work.
- Begin an unfinished thesis, select **Save private draft**, then return via your profile's **Drafts** tab. Resume it, verify fields/token/optional images, and publish. The matching draft is removed after publication succeeds; originals remain immutable.
- Verify the private Saved and Liked tabs. Liked means your current **agree votes**, not a separate like system.
- Create a collection. It starts private. Add a published thesis using its URL, slug or UUID. Enable public sharing only when you want visitors to see it.
- Open your profile while signed out or using another account. Drafts, saves, liked research, private collections and bookmark activity must be inaccessible. Visitors see public publications, append updates, featured research and public collections.
- Compare Published/Open/Resolved/Accuracy with existing records. Views aggregate unique viewer IDs per thesis, so the same person viewing two theses contributes two portfolio thesis views. Positive votes are actual agree rows. Earnings displays **Not enabled**; no payments, premium purchases or fabricated metrics were added.

## Scope and retention

Research cards label existing theses **Free** because THESIS currently has no premium access model. Cards use real tickers rather than invented analysis thumbnails. Public activity comes from publication and appended update records. Owner bookmark activity reflects current bookmarks; removing a bookmark removes its event, so this is not an immutable audit log.

Draft image uploads reuse the existing private `thesis-images` bucket and the owner's upload permissions. Published images become public through existing thesis image rules. Discarding a draft deletes its database record but retains its private uploaded files; automatic orphan-file cleanup is outside this change. No existing working tables are dropped, truncated or recreated.

Local verification: `npm test`, `npm run test:database`, `npm run typecheck`, changed-file ESLint and `npm run build`. Database tests run against isolated PostgreSQL fixtures and never write to production. The read-only preflight and verification scripts are the live-environment checks; the live migration is applied manually through Lovable.
