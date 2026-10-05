-- Read only. Run before the Step 2A migration. Every boolean should be true.
SELECT current_database() AS database_name,
 to_regclass('public.profiles') IS NOT NULL AND to_regclass('public.theses') IS NOT NULL AND
 to_regclass('public.profile_featured_theses') IS NOT NULL AS existing_research_present,
 to_regnamespace('thesis_commerce') IS NULL AND to_regclass('public.research_versions') IS NULL
 AND to_regclass('public.research_offers') IS NULL AND to_regclass('public.research_entitlements') IS NULL AS no_object_conflicts,
 NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='research-premium-images') AS no_bucket_conflict,
 EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('storage.objects') AND relrowsecurity) AS storage_rls_enabled,
 EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls) AS backend_role_ready,
 EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profile_featured_theses' AND policyname='featured_public') AS featured_policy_present,
 (SELECT count(*)=5 FROM pg_proc p WHERE p.oid IN (
 to_regprocedure('public.set_thesis_author()'),to_regprocedure('public.set_comment_author()'),
 to_regprocedure('public.protect_thesis_content()'),to_regprocedure('public.thesis_vote_counts(uuid)'),
 to_regprocedure('public.thesis_vote_totals(uuid[])'))) AS legacy_functions_present,
 (SELECT count(*)=4 FROM pg_proc p WHERE
 (p.oid IN (to_regprocedure('public.set_thesis_author()'),to_regprocedure('public.set_comment_author()')) AND p.prosrc LIKE '%public.profiles%') OR
 (p.oid IN (to_regprocedure('public.thesis_vote_counts(uuid)'),to_regprocedure('public.thesis_vote_totals(uuid[])')) AND p.prosrc LIKE '%public.thesis_votes%')) AS legacy_table_references_qualified;
