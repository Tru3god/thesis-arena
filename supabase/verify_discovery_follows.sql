-- Read-only post-deployment checks; no follow fixtures are written to the live database.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.profile_follows'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Follow RLS missing'; END IF;
 IF has_table_privilege('anon','public.profile_follows','INSERT') OR has_table_privilege('authenticated','public.profile_follows','UPDATE') OR has_table_privilege('authenticated','public.profile_follows','TRUNCATE') THEN RAISE EXCEPTION 'Unexpected follow privileges'; END IF;
 IF NOT has_table_privilege('anon','public.profile_follows','SELECT') OR NOT has_table_privilege('authenticated','public.profile_follows','INSERT') OR NOT has_table_privilege('authenticated','public.profile_follows','DELETE') THEN RAISE EXCEPTION 'Follow grants missing'; END IF;
 IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='profile_follows') <> 3 THEN RAISE EXCEPTION 'Inspect unexpected follow policies'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.profile_follows'::regclass AND contype='f') <> 2 OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.profile_follows'::regclass AND contype='p') THEN RAISE EXCEPTION 'Follow keys missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='profile_follows_following_idx') THEN RAISE EXCEPTION 'Follow reverse index missing'; END IF;
END $$;
SELECT jsonb_build_object('result','follow catalog checks passed','follow_rows',(SELECT count(*) FROM public.profile_follows),'profiles',(SELECT count(*) FROM public.profiles),'theses',(SELECT count(*) FROM public.theses)) AS verification;
