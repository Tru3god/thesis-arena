-- Run in the active Lovable Cloud SQL editor after the public-profile migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='thesis-avatars' AND public
    AND file_size_limit=2097152 AND allowed_mime_types=ARRAY['image/jpeg','image/png','image/webp']::text[])
  THEN RAISE EXCEPTION 'Avatar bucket configuration does not match the profile release'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass)
  THEN RAISE EXCEPTION 'Storage objects RLS is disabled'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname IN ('thesis_avatar_select_guard','thesis_avatar_insert_guard','thesis_avatar_update_guard','thesis_avatar_delete_guard','thesis_avatar_owner')) <> 5
  THEN RAISE EXCEPTION 'Avatar ownership policies are missing'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname IN ('thesis_avatar_select_guard','thesis_avatar_insert_guard','thesis_avatar_update_guard','thesis_avatar_delete_guard')
    AND permissive='RESTRICTIVE') <> 4
  THEN RAISE EXCEPTION 'Avatar guards must be restrictive'; END IF;
  IF NOT has_function_privilege('anon','public.thesis_profile_stats(uuid)','EXECUTE')
    OR (SELECT prosecdef FROM pg_proc WHERE oid='public.thesis_profile_stats(uuid)'::regprocedure)
  THEN RAISE EXCEPTION 'Profile stats must be public and use caller RLS'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='theses'
    AND policyname='thesis_profile_no_self_resolution' AND permissive='RESTRICTIVE')
  THEN RAISE EXCEPTION 'Prediction self-certification guard is missing'; END IF;
END $$;
SELECT jsonb_build_object('result','profile catalog checks passed',
  'profiles',(SELECT count(*) FROM public.profiles),
  'avatar_objects',(SELECT count(*) FROM storage.objects WHERE bucket_id='thesis-avatars'),
  'verified_outcomes',(SELECT count(*) FROM public.theses WHERE resolution_verified_at IS NOT NULL)) AS verification;
