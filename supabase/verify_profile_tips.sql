SELECT
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='thesis_tips' AND column_name='thesis_id' AND is_nullable='YES') AS profile_tips_supported,
 EXISTS(SELECT 1 FROM pg_class WHERE oid='public.thesis_tips'::regclass AND relrowsecurity) AS receipt_rls_enabled,
 NOT has_table_privilege('authenticated','public.thesis_tips','INSERT,UPDATE,DELETE') AS client_writes_denied,
 NOT has_function_privilege('anon','public.my_tip_dashboard(text,integer)','EXECUTE') AS anonymous_dashboard_denied,
 has_function_privilege('authenticated','public.my_tip_dashboard(text,integer)','EXECUTE') AS owner_dashboard_available,
 NOT (SELECT prosecdef FROM pg_proc WHERE oid='public.my_tip_dashboard(text,integer)'::regprocedure) AS dashboard_respects_rls,
 NOT has_function_privilege('authenticated','public.guard_thesis_tip()','EXECUTE') AS guard_not_callable;
