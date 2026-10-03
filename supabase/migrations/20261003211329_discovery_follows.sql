-- Additive migration. Stop for inspection if a previous follow implementation exists.
BEGIN;
DO $$ BEGIN
  IF to_regclass('public.profile_follows') IS NOT NULL OR to_regprocedure('public.thesis_follow_counts(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Existing follow implementation found; inspect and reconcile without replacing data';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name ILIKE '%follow%') THEN
    RAISE EXCEPTION 'Existing social table found; inspect and reuse before proceeding';
  END IF;
END $$;
CREATE TABLE public.profile_follows (
  follower_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  following_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CONSTRAINT profile_follows_not_self CHECK (follower_id <> following_id)
);
CREATE INDEX thesis_discovery_username_idx ON public.profiles(username text_pattern_ops);
CREATE INDEX profile_follows_following_idx ON public.profile_follows(following_id, follower_id);
CREATE TRIGGER profile_follows_stamp BEFORE INSERT ON public.profile_follows
  FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
ALTER TABLE public.profile_follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_follows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.profile_follows TO anon, authenticated;
GRANT INSERT, DELETE ON public.profile_follows TO authenticated;
CREATE POLICY follows_public_read ON public.profile_follows FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY follows_own_insert ON public.profile_follows FOR INSERT TO authenticated
  WITH CHECK (follower_id = (SELECT auth.uid()) AND follower_id <> following_id);
CREATE POLICY follows_own_delete ON public.profile_follows FOR DELETE TO authenticated
  USING (follower_id = (SELECT auth.uid()));
CREATE FUNCTION public.thesis_follow_counts(_user_id uuid)
RETURNS TABLE(followers bigint, following bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT (SELECT count(*) FROM public.profile_follows WHERE following_id = _user_id),
         (SELECT count(*) FROM public.profile_follows WHERE follower_id = _user_id)
$$;
REVOKE ALL ON FUNCTION public.thesis_follow_counts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_follow_counts(uuid) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
