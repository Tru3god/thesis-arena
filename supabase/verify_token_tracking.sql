-- Read-only catalog checks. Compare record counts with the inspection export.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='token_watchlist' AND c.relrowsecurity) THEN RAISE EXCEPTION 'Watchlist RLS missing'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='token_watchlist') <> 3 THEN RAISE EXCEPTION 'Watchlist policies missing or unexpected'; END IF;
  IF has_table_privilege('anon','public.token_watchlist','SELECT') OR has_table_privilege('anon','public.token_watchlist','INSERT') OR has_table_privilege('anon','public.token_watchlist','DELETE') THEN RAISE EXCEPTION 'Anonymous watchlist access'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','DELETE']) privilege WHERE NOT has_table_privilege('authenticated','public.token_watchlist',privilege)) OR has_table_privilege('authenticated','public.token_watchlist','UPDATE') OR has_table_privilege('authenticated','public.token_watchlist','TRUNCATE') THEN RAISE EXCEPTION 'Incorrect watchlist grants'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.token_watchlist'::regclass AND contype='p') OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.token_watchlist'::regclass AND contype='f' AND confrelid='public.profiles'::regclass) THEN RAISE EXCEPTION 'Watchlist key or profile reference missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.theses'::regclass AND tgname='thesis_market_token_immutable' AND tgenabled='O') OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.token_watchlist'::regclass AND tgname='token_watchlist_stamp' AND tgenabled='O') THEN RAISE EXCEPTION 'Immutable token identity or server timestamp trigger missing'; END IF;
  IF to_regclass('public.token_watchlist_feed') IS NULL OR to_regclass('public.theses_market_token_feed') IS NULL THEN RAISE EXCEPTION 'Tracking indexes missing'; END IF;
  IF has_function_privilege('anon','thesis_private.protect_market_token()','EXECUTE') OR has_function_privilege('authenticated','thesis_private.protect_market_token()','EXECUTE') THEN RAISE EXCEPTION 'Internal function grant exposed'; END IF;
END $$;
SELECT 'token tracking catalog checks passed' AS result,
  (SELECT count(*) FROM public.theses) AS theses,
  (SELECT count(*) FROM public.profiles) AS profiles,
  (SELECT count(*) FROM public.theses WHERE market_token_id IS NOT NULL) AS explicitly_linked_theses,
  (SELECT count(*) FROM public.token_watchlist) AS watchlist_entries;
