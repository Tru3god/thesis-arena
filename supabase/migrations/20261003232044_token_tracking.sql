-- Additive migration: existing publications remain unchanged and unassociated.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF to_regclass('public.profiles') IS NULL OR to_regprocedure('thesis_private.stamp_record()') IS NULL THEN
    RAISE EXCEPTION 'Complete the existing THESIS architecture migration first';
  END IF;
  IF to_regclass('public.token_watchlist') IS NOT NULL OR EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='market_token_id'
  ) THEN RAISE EXCEPTION 'Token tracking already exists; inspect it instead of overwriting it'; END IF;
END $$;
CREATE TABLE public.token_watchlist (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  token_id text NOT NULL CHECK (token_id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,token_id)
);
ALTER TABLE public.token_watchlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.token_watchlist FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.token_watchlist TO authenticated;
CREATE POLICY token_watchlist_read ON public.token_watchlist FOR SELECT TO authenticated USING ((SELECT auth.uid())=user_id);
CREATE POLICY token_watchlist_add ON public.token_watchlist FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid())=user_id);
CREATE POLICY token_watchlist_remove ON public.token_watchlist FOR DELETE TO authenticated USING ((SELECT auth.uid())=user_id);
CREATE TRIGGER token_watchlist_stamp BEFORE INSERT ON public.token_watchlist FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
CREATE INDEX token_watchlist_feed ON public.token_watchlist(user_id,created_at DESC,token_id);
ALTER TABLE public.theses ADD COLUMN market_token_id text CHECK (market_token_id IS NULL OR market_token_id ~ '^[a-z0-9][a-z0-9-]{0,99}$');
CREATE INDEX theses_market_token_feed ON public.theses(market_token_id,created_at DESC,id DESC) WHERE market_token_id IS NOT NULL;
CREATE FUNCTION thesis_private.protect_market_token() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.market_token_id IS DISTINCT FROM OLD.market_token_id THEN RAISE EXCEPTION 'Published token identity is immutable'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.protect_market_token() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_market_token_immutable BEFORE UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_market_token();
NOTIFY pgrst, 'reload schema';
COMMIT;
