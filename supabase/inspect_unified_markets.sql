-- Read only. Run in THESIS Lovable Cloud before migration.
SELECT 'theses' AS table_name,count(*) FROM public.theses UNION ALL SELECT 'profiles',count(*) FROM public.profiles;
SELECT column_name,data_type,column_default,is_nullable FROM information_schema.columns
 WHERE table_schema='public' AND table_name='theses' ORDER BY ordinal_position;
SELECT tgname,pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid='public.theses'::regclass AND NOT tgisinternal;
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.theses'::regclass;
SELECT policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename='theses';
SELECT relrowsecurity FROM pg_class WHERE oid='public.theses'::regclass;
SELECT grantee,privilege_type FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='theses' AND grantee IN ('anon','authenticated');
