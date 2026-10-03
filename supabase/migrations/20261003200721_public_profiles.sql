-- Additive public-profile statistics and avatar security. No original rows are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
DO $$
BEGIN
  IF to_regclass('public.saved_theses') IS NULL OR to_regnamespace('thesis_private') IS NULL
  THEN RAISE EXCEPTION 'Apply and verify the Stage B architecture migration first'; END IF;
  IF to_regclass('storage.objects') IS NULL OR to_regclass('storage.buckets') IS NULL
  THEN RAISE EXCEPTION 'Supabase Storage must be enabled before applying profile permissions'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass)
  THEN RAISE EXCEPTION 'Storage objects RLS is disabled; inspect Storage configuration'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses'
    AND column_name IN ('prediction_outcome','resolution_verified_at','resolution_source'))
  THEN RAISE EXCEPTION 'Resolution metadata already exists; inspect before changing it'; END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'thesis-avatars'
    AND (name <> 'thesis-avatars' OR public IS DISTINCT FROM true OR file_size_limit IS DISTINCT FROM 2097152
      OR allowed_mime_types IS DISTINCT FROM ARRAY['image/jpeg','image/png','image/webp']::text[]))
  THEN RAISE EXCEPTION 'Existing thesis-avatars bucket has different settings; review without overwriting'; END IF;
END $$;

ALTER TABLE public.theses
  ADD COLUMN prediction_outcome text,
  ADD COLUMN resolution_verified_at timestamptz,
  ADD COLUMN resolution_source text,
  ADD CONSTRAINT thesis_profile_outcome_check CHECK (prediction_outcome IS NULL OR prediction_outcome IN ('correct','incorrect','void')),
  ADD CONSTRAINT thesis_profile_verified_check CHECK (resolution_verified_at IS NULL OR (
    resolved_at IS NOT NULL AND prediction_outcome IS NOT NULL
    AND resolution_source IS NOT NULL AND resolution_source ~ '^https://[^[:space:]]+$'));
-- Public authors cannot self-certify an outcome while publishing. Existing no-UPDATE
-- grants and immutable-original triggers continue to protect published records.
CREATE POLICY thesis_profile_no_self_resolution ON public.theses AS RESTRICTIVE
  FOR INSERT TO anon,authenticated WITH CHECK (
    prediction_outcome IS NULL AND resolution_verified_at IS NULL AND resolution_source IS NULL);

CREATE FUNCTION public.thesis_profile_stats(_user_id uuid)
RETURNS TABLE(published bigint,open bigint,resolved bigint,expired bigint,eligible bigint,correct bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH records AS (
    SELECT resolved_at,expires_at,
      (resolved_at IS NOT NULL AND resolution_verified_at IS NOT NULL
        AND prediction_outcome IN ('correct','incorrect') AND resolution_source IS NOT NULL
        AND target_price IS NOT NULL AND target_price > 0 AND expires_at IS NOT NULL
        AND expires_at > created_at AND length(trim(invalidation)) >= 10) AS qualifies,
      prediction_outcome
    FROM public.theses WHERE author_id = _user_id AND NOT is_demo
      AND status IN ('published','resolved')
  )
  SELECT count(*),
    count(*) FILTER (WHERE resolved_at IS NULL AND (expires_at IS NULL OR expires_at >= now())),
    count(*) FILTER (WHERE resolved_at IS NOT NULL),
    count(*) FILTER (WHERE resolved_at IS NULL AND expires_at < now()),
    count(*) FILTER (WHERE qualifies),
    count(*) FILTER (WHERE qualifies AND prediction_outcome = 'correct')
  FROM records;
$$;
REVOKE ALL ON FUNCTION public.thesis_profile_stats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_profile_stats(uuid) TO anon,authenticated;

-- Supabase bucket configuration only. No storage object metadata is edited.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('thesis-avatars','thesis-avatars',true,2097152,ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO NOTHING;

-- Public bucket URLs serve the images. SQL listing and management remain owner-only.
-- Restrictive guards prevent any pre-existing broad storage policy from granting
-- access to someone else's avatar. Other buckets retain their existing policies.
CREATE POLICY thesis_avatar_select_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING (bucket_id <> 'thesis-avatars' OR (owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)));
CREATE POLICY thesis_avatar_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated
  WITH CHECK (bucket_id <> 'thesis-avatars' OR (owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)));
CREATE POLICY thesis_avatar_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated
  USING (bucket_id <> 'thesis-avatars' OR (owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)))
  WITH CHECK (bucket_id <> 'thesis-avatars' OR (owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)));
CREATE POLICY thesis_avatar_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated
  USING (bucket_id <> 'thesis-avatars' OR (owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)));
CREATE POLICY thesis_avatar_owner ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'thesis-avatars' AND owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text))
  WITH CHECK (bucket_id = 'thesis-avatars' AND owner_id = (SELECT auth.uid()::text)
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text));
NOTIFY pgrst, 'reload schema';
COMMIT;
