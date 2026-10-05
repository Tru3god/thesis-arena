-- Read-only, one result row. All booleans must be true after migration.
SELECT
 (SELECT count(*)=4 AND bool_and(relrowsecurity) FROM pg_class WHERE oid IN
  (to_regclass('public.profile_featured_theses'),to_regclass('public.thesis_drafts'),to_regclass('public.research_collections'),to_regclass('public.research_collection_items'))) AS new_tables_rls_enabled,
 EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='research_label') AS research_label_ready,
 NOT has_table_privilege('anon','public.thesis_drafts','SELECT') AND NOT has_table_privilege('anon','public.thesis_drafts','INSERT') AS drafts_not_public,
 has_table_privilege('authenticated','public.thesis_drafts','SELECT,INSERT,UPDATE,DELETE') AS owners_can_manage_drafts,
 NOT has_table_privilege('authenticated','public.thesis_drafts','TRUNCATE') AS drafts_cannot_be_truncated,
 has_function_privilege('anon','public.research_portfolio_metrics(uuid)','EXECUTE') AS public_metrics_ready,
 has_function_privilege('anon','public.research_activity(uuid,boolean,integer)','EXECUTE') AS public_activity_ready,
 (SELECT NOT prosecdef FROM pg_proc WHERE oid='public.research_activity(uuid,boolean,integer)'::regprocedure) AS activity_uses_caller_permissions,
 (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='thesis_analytics.portfolio_metrics(uuid)'::regprocedure) AS aggregate_function_hardened,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.profile_featured_theses'::regclass AND tgname='featured_guard' AND NOT tgisinternal) AS featured_author_guard,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.thesis_drafts'::regclass AND tgname='drafts_touch' AND NOT tgisinternal) AS draft_timestamps_guarded,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.research_collection_items'::regclass AND contype='p') AS collection_items_unique;
