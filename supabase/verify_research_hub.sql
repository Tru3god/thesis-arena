-- Read-only verification after applying research_hub_drafts.
SELECT c.relrowsecurity AS rls_enabled,
       NOT has_table_privilege('anon',c.oid,'SELECT') AS anonymous_read_blocked,
       NOT has_column_privilege('authenticated',c.oid,'user_id','UPDATE') AS author_change_blocked,
       NOT has_column_privilege('authenticated',c.oid,'status','INSERT') AS claimed_funding_blocked,
       NOT has_column_privilege('authenticated',c.oid,'status','UPDATE') AS status_change_blocked,
       NOT has_column_privilege('authenticated',c.oid,'created_at','INSERT') AS client_timestamp_blocked,
       has_table_privilege('authenticated',c.oid,'SELECT') AS owner_reads_granted,
       has_column_privilege('authenticated',c.oid,'title','UPDATE') AS draft_edit_granted
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname='research_request_drafts';
SELECT policyname,cmd,roles,qual,with_check FROM pg_policies
WHERE schemaname='public' AND tablename='research_request_drafts';
SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint
WHERE conrelid='public.research_request_drafts'::regclass ORDER BY conname;
