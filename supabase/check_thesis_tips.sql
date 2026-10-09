-- Inspection only. Run in the THESIS Lovable Cloud database before the migration.
SELECT
 to_regclass('public.thesis_tips') IS NULL AS no_conflicting_tip_table,
 to_regclass('public.theses') IS NOT NULL AS theses_exist,
 to_regclass('public.profiles') IS NOT NULL AS profiles_exist,
 to_regclass('public.user_embedded_wallets') IS NOT NULL AS embedded_wallets_exist,
 to_regclass('auth.sessions') IS NOT NULL AS sessions_exist,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='author_id' AND data_type='uuid') AS existing_author_column,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='status') AS thesis_status_column,
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='is_demo') AS demo_column;
