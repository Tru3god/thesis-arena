# Username search and follows

This migration builds on Stage B, the architecture migration and public profiles. It does not change thesis content, saved theses, auth accounts or existing profiles. Username prefix search uses an additive index; ticker search uses the existing ticker index. Follow relationships and their counts are public. A follow does not notify another user or change the home feed.

## Lovable Cloud deployment

The connected personal Supabase project is separate from this app. Run these files in the THESIS **Lovable Cloud SQL editor**, not that personal project.

1. Run `supabase/inspect_discovery_follows.sql`. Review the single JSON output. If any social tables or functions exist, stop and reconcile with that implementation before applying this migration.
2. Run `supabase/migrations/20261003211329_discovery_follows.sql`. It executes in a transaction and refuses pre-existing follow implementations. No working tables are dropped, truncated or recreated. DELETE appears only in permissions for users to unfollow their own relationships.
3. Run `supabase/verify_discovery_follows.sql`. Expect `follow catalog checks passed`, with existing profile/thesis counts preserved. Export the JSON result for review.
4. Merge the application PR after verification. Lovable syncs the merged branch; verify the preview before publishing.

## Acceptance checks

- Signed out: search `@username`, click a result and open its public profile; follower and following counts load. Follow asks for sign-in.
- Search `$BTC` or `btc`: only published, non-demo theses whose ticker is BTC appear. Username results use a literal prefix; underscores are not wildcards. Search runs against the full database, 20 theses per page, and caps username suggestions at 10 (narrow the prefix for more). Clear restores the existing community feed.
- Open a real thesis: click its author avatar, name or current username to open `/u/username`. Historical demo authors without accounts remain plain identities.
- Account A: open B's profile, Follow, then Unfollow. Both accounts' relevant counts update. Refresh preserves the relationship state. Repeated follows never produce duplicate rows.
- Self profile: no follow control. Account B cannot delete a follow owned by A. These permissions are covered by database role tests.

Local verification uses PGlite with the Stage B fixture, real RLS roles, and the architecture migration. It does not establish that a migration was applied to the live project. Existing saved-thesis visibility and verified prediction statistics stay unchanged.
