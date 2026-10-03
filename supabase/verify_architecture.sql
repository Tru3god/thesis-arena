-- Run in THESIS's Lovable Cloud SQL editor AFTER the architecture migration.
-- Read-only catalog checks; no user records are returned or modified.
DO $$
DECLARE item text; role_name text;
BEGIN
  FOREACH item IN ARRAY ARRAY['profiles','theses','saved_theses','thesis_updates','thesis_comments','thesis_votes'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.' || item) AND relrowsecurity)
    THEN RAISE EXCEPTION 'Missing table or RLS: %', item; END IF;
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(role_name,'public.' || item,'TRUNCATE')
      THEN RAISE EXCEPTION 'Unexpected TRUNCATE privilege: % on %',role_name,item; END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.theses WHERE user_id IS DISTINCT FROM author_id
    OR asset_name IS DISTINCT FROM asset OR direction IS DISTINCT FROM lower(position)
    OR time_horizon IS DISTINCT FROM horizon OR evidence_url IS DISTINCT FROM evidence[1])
  THEN RAISE EXCEPTION 'Thesis compatibility backfill does not match Stage B fields'; END IF;
  IF EXISTS (SELECT 1 FROM public.thesis_updates WHERE user_id IS DISTINCT FROM author_id OR content IS DISTINCT FROM body)
  THEN RAISE EXCEPTION 'Update compatibility backfill does not match Stage B fields'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id))
  THEN RAISE EXCEPTION 'An auth account has no profile'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND NOT convalidated)
  THEN RAISE EXCEPTION 'Unvalidated constraints require review'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.saved_theses'::regclass
    AND contype = 'u' AND array_length(conkey,1) = 2 AND conkey @> ARRAY[
      (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.saved_theses'::regclass AND attname = 'user_id'),
      (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.saved_theses'::regclass AND attname = 'thesis_id')])
  THEN RAISE EXCEPTION 'Missing bookmark uniqueness constraint'; END IF;
  FOREACH item IN ARRAY ARRAY['thesis_arch_latest','thesis_arch_ticker','thesis_arch_author','thesis_arch_user','thesis_arch_saved_feed'] LOOP
    IF to_regclass('public.' || item) IS NULL THEN RAISE EXCEPTION 'Missing index: %',item; END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O'
      AND tgname IN ('thesis_arch_on_signup','theses_immutable','theses_set_author','comments_set_author',
      'aa_thesis_arch_sync','thesis_arch_immutable','thesis_arch_update_sync',
      'thesis_arch_profile_stamp','thesis_arch_saved_stamp','thesis_arch_vote_stamp')) <> 10
  THEN RAISE EXCEPTION 'Expected architecture/Stage B triggers are missing or disabled'; END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_function_privilege(role_name,'thesis_private.create_profile(uuid,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Private profile creation is exposed to %',role_name; END IF;
  END LOOP;
END $$;

SELECT jsonb_pretty(jsonb_build_object(
  'result','architecture catalog checks passed',
  'rows',jsonb_build_object(
    'profiles',(SELECT count(*) FROM public.profiles),
    'theses',(SELECT count(*) FROM public.theses),
    'saved_theses',(SELECT count(*) FROM public.saved_theses),
    'thesis_updates',(SELECT count(*) FROM public.thesis_updates),
    'thesis_comments',(SELECT count(*) FROM public.thesis_comments),
    'thesis_votes',(SELECT count(*) FROM public.thesis_votes)
  ),
  'legacy_targets_left_unparsed',(SELECT count(*) FROM public.theses WHERE target IS NOT NULL AND target_price IS NULL),
  'anonymous_historical_theses',(SELECT count(*) FROM public.theses WHERE user_id IS NULL),
  'onboarding_pending',(SELECT count(*) FROM public.profiles WHERE NOT onboarding_completed)
)) AS verification;
