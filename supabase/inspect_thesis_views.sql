-- Read-only preflight in the active THESIS Lovable SQL editor.
SELECT table_name,column_name,data_type,is_nullable,column_default
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('profiles','theses','thesis_views')
ORDER BY table_name,ordinal_position;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies WHERE tablename IN ('profiles','theses','thesis_views');
SELECT n.nspname,p.proname,pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE p.proname IN ('record_thesis_view','thesis_view_totals','record_view','view_totals');
SELECT nspname FROM pg_namespace WHERE nspname='thesis_analytics';
SELECT id,slug,status,is_demo,author_id,created_at FROM public.theses ORDER BY created_at DESC LIMIT 5;
