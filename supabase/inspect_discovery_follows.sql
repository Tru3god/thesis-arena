-- Read only. Run before the migration; share the single JSON result if tables exist.
SELECT jsonb_build_object(
 'social_tables', (SELECT coalesce(jsonb_agg(jsonb_build_object('table', table_name,'column',column_name,'type',data_type)), '[]') FROM information_schema.columns WHERE table_schema='public' AND (table_name IN ('profile_follows','follows','user_follows','followers') OR table_name ILIKE '%follow%')),
 'policies', (SELECT coalesce(jsonb_agg(to_jsonb(p)), '[]') FROM pg_policies p WHERE schemaname='public' AND tablename ILIKE '%follow%'),
 'functions', (SELECT coalesce(jsonb_agg(pg_get_functiondef(p.oid)), '[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ILIKE '%follow%' AND p.prokind='f'),
 'profiles', (SELECT count(*) FROM public.profiles),
 'theses', (SELECT count(*) FROM public.theses)
) AS inspection;
