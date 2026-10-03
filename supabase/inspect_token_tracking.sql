-- Read-only preflight: run in the THESIS Lovable Cloud SQL editor.
SELECT 'theses' AS table_name,count(*) AS records FROM public.theses
UNION ALL SELECT 'profiles',count(*) FROM public.profiles;
SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND (table_name='token_watchlist' OR (table_name='theses' AND column_name='market_token_id')) ORDER BY table_name,column_name;
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename='token_watchlist';
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('theses','token_watchlist') ORDER BY tablename,indexname;
