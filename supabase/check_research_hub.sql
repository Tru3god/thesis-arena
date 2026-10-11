-- Run in the existing THESIS Lovable Cloud SQL editor before the migration.
-- Read-only. If any existing implementation appears, inspect it before applying.
SELECT current_database(), current_setting('server_version') AS postgres_version;
SELECT table_schema, table_name FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog','information_schema')
AND (table_name ILIKE '%bounty%' OR table_name ILIKE '%commission%' OR table_name ILIKE '%research_request%' OR table_name ILIKE '%escrow%')
ORDER BY table_schema,table_name;
SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('profiles','research_request_drafts')
ORDER BY table_name,ordinal_position;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check FROM pg_policies
WHERE tablename ILIKE '%bounty%' OR tablename ILIKE '%commission%' OR tablename ILIKE '%research_request%';
SELECT to_regclass('public.profiles') IS NOT NULL AS profiles_exists,
       to_regclass('public.research_request_drafts') IS NULL AS draft_table_available;
