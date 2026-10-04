-- Read only. Run in THESIS's Lovable Cloud SQL editor BEFORE the migration.
SELECT jsonb_build_object(
 'tables', (SELECT coalesce(jsonb_agg(jsonb_build_object('schema',table_schema,'table',table_name)), '[]') FROM information_schema.tables WHERE table_schema IN ('public','thesis_private') AND (table_name ILIKE '%resol%' OR table_name ILIKE '%review%' OR table_name ILIKE '%outcome%')),
 'columns', (SELECT coalesce(jsonb_agg(jsonb_build_object('name',column_name,'type',data_type)), '[]') FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND (column_name ILIKE '%resol%' OR column_name ILIKE '%outcome%')),
 'functions', (SELECT coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'definition',pg_get_functiondef(p.oid))), '[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_private') AND p.prokind='f' AND (p.proname ILIKE '%resol%' OR p.proname ILIKE '%review%' OR p.proname='thesis_profile_stats')),
 'profiles', (SELECT count(*) FROM public.profiles), 'theses', (SELECT count(*) FROM public.theses),
 'resolved', (SELECT count(*) FROM public.theses WHERE resolved_at IS NOT NULL),
 'verified', (SELECT count(*) FROM public.theses WHERE resolution_verified_at IS NOT NULL)
) AS resolution_inspection;
