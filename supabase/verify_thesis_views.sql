-- Read-only security catalog checks. All should be true.
SELECT c.relrowsecurity AS rls_enabled,
 NOT has_table_privilege('anon','public.thesis_views','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS anon_private,
 NOT has_table_privilege('authenticated','public.thesis_views','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS authenticated_private
FROM pg_class c WHERE c.oid='public.thesis_views'::regclass;
SELECT n.nspname,p.proname,p.prosecdef,p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='thesis_analytics' OR (n.nspname='public' AND p.proname IN ('record_thesis_view','thesis_view_totals'));

-- Rollback-only smoke test on one existing real thesis. Does not leave test views behind.
BEGIN;
DO $$
DECLARE tid uuid; viewer uuid := gen_random_uuid(); first_count bigint; second_count bigint; stamp timestamptz;
BEGIN
 SELECT id INTO tid FROM public.theses WHERE NOT is_demo AND author_id IS NOT NULL
  AND status IN ('published','resolved') ORDER BY created_at DESC LIMIT 1;
 IF tid IS NULL THEN RAISE NOTICE 'No real published thesis yet; skip dedup smoke test'; RETURN; END IF;
 first_count := public.record_thesis_view(tid,viewer);
 SELECT created_at INTO stamp FROM public.thesis_views WHERE thesis_id=tid AND viewer_id=viewer;
 second_count := public.record_thesis_view(tid,viewer);
 IF first_count <> second_count OR stamp IS DISTINCT FROM
  (SELECT created_at FROM public.thesis_views WHERE thesis_id=tid AND viewer_id=viewer) THEN
  RAISE EXCEPTION 'Repeat opens changed count or original timestamp';
 END IF;
 RAISE NOTICE 'Deduplication and original timestamp verified; transaction will roll back';
END $$;
ROLLBACK;
