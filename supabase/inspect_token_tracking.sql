-- Read-only preflight: run in the THESIS Lovable Cloud SQL editor.
-- One JSON result preserves counts and every catalog section in a CSV export.
SELECT jsonb_build_object(
  'theses', (SELECT count(*) FROM public.theses),
  'profiles', (SELECT count(*) FROM public.profiles),
  'tables', (SELECT coalesce(jsonb_agg(jsonb_build_object('schema',table_schema,'table',table_name)),'[]') FROM information_schema.tables WHERE table_schema IN ('public','thesis_private') AND (table_name ILIKE '%token%' OR table_name ILIKE '%watch%' OR table_name ILIKE '%market%')),
  'columns', (SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'name',column_name,'type',data_type,'nullable',is_nullable)),'[]') FROM information_schema.columns WHERE table_schema='public' AND (table_name='token_watchlist' OR (table_name='theses' AND column_name ILIKE '%token%'))),
  'policies', (SELECT coalesce(jsonb_agg(jsonb_build_object('name',policyname,'roles',roles,'command',cmd,'using',qual,'check',with_check)),'[]') FROM pg_policies WHERE schemaname='public' AND tablename='token_watchlist'),
  'indexes', (SELECT coalesce(jsonb_agg(jsonb_build_object('table',tablename,'name',indexname,'definition',indexdef)),'[]') FROM pg_indexes WHERE schemaname='public' AND tablename IN ('theses','token_watchlist')),
  'functions', (SELECT coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'definition',pg_get_functiondef(p.oid))),'[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_private') AND p.prokind='f' AND (p.proname ILIKE '%token%' OR p.proname ILIKE '%watch%' OR p.proname ILIKE '%market%'))
) AS token_tracking_inspection;
