-- Read only; compare counts with pre-migration inspection.
SELECT 'theses' AS table_name,count(*) FROM public.theses UNION ALL SELECT 'profiles',count(*) FROM public.profiles;
SELECT count(*) FILTER (WHERE market_identity IS NOT NULL) AS onchain_theses,
 count(*) FILTER (WHERE market_baseline IS NOT NULL) AS stored_snapshots FROM public.theses;
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.theses'::regclass AND conname IN ('thesis_onchain_identity_check','thesis_baseline_shape');
SELECT tgname,pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid='public.theses'::regclass AND tgname='thesis_market_snapshot_immutable';
SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='theses_onchain_latest';
SELECT relrowsecurity FROM pg_class WHERE oid='public.theses'::regclass;
SELECT policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename='theses';
SELECT has_function_privilege('anon','thesis_private.protect_market_snapshot()','EXECUTE') AS anon_can_execute,
 has_function_privilege('authenticated','thesis_private.protect_market_snapshot()','EXECUTE') AS authenticated_can_execute;
