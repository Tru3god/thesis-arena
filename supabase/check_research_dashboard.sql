-- Read-only preflight. Run in the THESIS Lovable Cloud SQL editor.
SELECT
 current_database() AS database_name,
 to_regclass('public.profiles') IS NOT NULL AS profiles_exist,
 to_regclass('public.theses') IS NOT NULL AS theses_exist,
 to_regclass('public.saved_theses') IS NOT NULL AS bookmarks_exist,
 to_regclass('public.thesis_updates') IS NOT NULL AS updates_exist,
 to_regclass('public.thesis_votes') IS NOT NULL AS votes_exist,
 to_regclass('public.thesis_views') IS NOT NULL AND to_regnamespace('thesis_analytics') IS NOT NULL AS unique_views_ready,
 NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='research_label')
 AND to_regclass('public.profile_featured_theses') IS NULL
 AND to_regclass('public.thesis_drafts') IS NULL
 AND to_regclass('public.research_collections') IS NULL
 AND to_regclass('public.research_collection_items') IS NULL
 AND to_regprocedure('public.research_portfolio_metrics(uuid)') IS NULL
 AND to_regprocedure('thesis_analytics.portfolio_metrics(uuid)') IS NULL
 AND to_regprocedure('public.research_activity(uuid,boolean,integer)') IS NULL
 AND to_regprocedure('thesis_analytics.research_touch()') IS NULL
 AND to_regprocedure('thesis_analytics.featured_guard()') IS NULL AS new_object_names_available;
