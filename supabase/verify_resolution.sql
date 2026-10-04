-- Read only catalog assertions after applying the resolution migration.
DO $$ DECLARE role_name text; table_name text; BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='thesis_resolution_requests' AND c.relrowsecurity)
 OR NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='thesis_private' AND c.relname='resolution_reviewers' AND c.relrowsecurity) THEN RAISE EXCEPTION 'Resolution RLS missing'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  FOREACH table_name IN ARRAY ARRAY['public.theses','public.thesis_resolution_requests','thesis_private.resolution_reviewers'] LOOP
   IF has_table_privilege(role_name,table_name,'UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'Unexpected mutation privilege: %, %',role_name,table_name; END IF;
  END LOOP;
  IF has_table_privilege(role_name,'thesis_private.resolution_reviewers','SELECT,INSERT') THEN RAISE EXCEPTION 'Reviewer membership exposed'; END IF;
 END LOOP;
 IF has_function_privilege('anon','public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb)','EXECUTE') OR has_function_privilege('anon','public.thesis_can_review()','EXECUTE') THEN RAISE EXCEPTION 'Anonymous review access'; END IF;
 IF NOT has_function_privilege('authenticated','public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb)','EXECUTE') OR NOT has_table_privilege('authenticated','public.thesis_resolution_requests','INSERT') THEN RAISE EXCEPTION 'Authenticated workflow missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='resolution_requests_one_pending' AND indexdef LIKE 'CREATE UNIQUE INDEX%') THEN RAISE EXCEPTION 'Pending uniqueness missing'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.thesis_resolution_requests'::regclass AND contype='f')<>3 THEN RAISE EXCEPTION 'Resolution foreign keys missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb)'::regprocedure AND prosecdef AND proconfig @> ARRAY['search_path=""']) THEN RAISE EXCEPTION 'Bounded review function configuration missing'; END IF;
END $$;
SELECT 'resolution catalog checks passed' AS result,
 (SELECT count(*) FROM public.profiles) AS profiles,
 (SELECT count(*) FROM public.theses) AS theses,
 (SELECT count(*) FROM public.thesis_resolution_requests WHERE status='pending') AS pending_requests,
 (SELECT count(*) FROM thesis_private.resolution_reviewers) AS designated_reviewers,
 (SELECT count(*) FROM public.theses WHERE resolution_verified_at IS NOT NULL) AS verified;
