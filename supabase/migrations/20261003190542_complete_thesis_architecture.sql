-- Additive upgrade for THESIS's exported Stage B schema, not a fresh-project seed.
-- Run as the database owner. Any conflict aborts the entire transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
DECLARE item text;
BEGIN
  FOREACH item IN ARRAY ARRAY['profiles','theses','thesis_updates','thesis_comments','thesis_votes'] LOOP
    IF to_regclass('public.' || item) IS NULL THEN
      RAISE EXCEPTION 'Missing Stage B table %. Refusing to initialize a different database.', item;
    END IF;
  END LOOP;
  IF to_regnamespace('thesis_private') IS NOT NULL THEN
    RAISE EXCEPTION 'thesis_private already exists. Inspect its implementation before applying this upgrade.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
      AND ((table_name = 'theses' AND column_name IN
        ('user_id','asset_name','direction','time_horizon','target_price','evidence_url','status'))
        OR (table_name = 'thesis_updates' AND column_name IN ('user_id','content'))
        OR (table_name = 'profiles' AND column_name IN ('updated_at','onboarding_completed')))
  ) THEN
    RAISE EXCEPTION 'Architecture columns already exist. Inspect that implementation before applying this migration.';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O'
      AND ((tgrelid = 'public.theses'::regclass AND tgname IN ('theses_set_author','theses_immutable'))
        OR (tgrelid = 'public.thesis_comments'::regclass AND tgname = 'comments_set_author'))) <> 3
  THEN RAISE EXCEPTION 'Expected Stage B author/immutability triggers are missing or disabled.'; END IF;
END $$;

-- Lock before copying fields so no publication can miss the compatibility backfill.
LOCK TABLE public.profiles, public.theses, public.thesis_updates,
  public.thesis_comments, public.thesis_votes IN SHARE ROW EXCLUSIVE MODE;
CREATE SCHEMA IF NOT EXISTS thesis_private;
REVOKE ALL ON SCHEMA thesis_private FROM PUBLIC, anon, authenticated;

ALTER TABLE public.profiles
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN onboarding_completed boolean NOT NULL DEFAULT true;
ALTER TABLE public.theses
  ADD COLUMN user_id uuid,
  ADD COLUMN asset_name text,
  ADD COLUMN direction text,
  ADD COLUMN time_horizon text,
  ADD COLUMN target_price numeric,
  ADD COLUMN evidence_url text,
  ADD COLUMN status text NOT NULL DEFAULT 'published';
ALTER TABLE public.thesis_updates ADD COLUMN user_id uuid, ADD COLUMN content text;

-- Only NEW fields are filled. No existing Stage B value is rewritten.
-- Legacy targets such as '$120k' stay verbatim; ambiguous prices remain NULL.
UPDATE public.theses SET
  user_id = author_id, asset_name = asset, direction = lower(position),
  time_horizon = horizon,
  target_price = CASE WHEN target ~ '^[0-9]+(\.[0-9]+)?$' THEN target::numeric END,
  evidence_url = evidence[1],
  status = CASE WHEN resolved_at IS NOT NULL THEN 'resolved' ELSE 'published' END;
UPDATE public.thesis_updates SET user_id = author_id, content = body;

ALTER TABLE public.theses
  ALTER COLUMN asset_name SET NOT NULL,
  ALTER COLUMN direction SET NOT NULL,
  ALTER COLUMN time_horizon SET NOT NULL,
  ALTER COLUMN slug SET DEFAULT ('thesis-' || gen_random_uuid()::text),
  ALTER COLUMN created_at SET DEFAULT now(),
  ADD CONSTRAINT thesis_arch_compatibility CHECK (
    user_id IS NOT DISTINCT FROM author_id AND asset_name = asset
    AND direction = lower(position) AND time_horizon = horizon
    AND evidence_url IS NOT DISTINCT FROM evidence[1]
  ),
  ADD CONSTRAINT thesis_arch_direction CHECK (direction IN ('bullish','bearish')),
  ADD CONSTRAINT thesis_arch_status CHECK (status IN ('published','resolved')),
  ADD CONSTRAINT thesis_arch_price CHECK (
    target_price IS NULL OR (target_price >= 0 AND target_price < 'Infinity'::numeric)
  );
ALTER TABLE public.thesis_updates
  ALTER COLUMN user_id SET NOT NULL, ALTER COLUMN content SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT now(),
  ADD CONSTRAINT thesis_arch_update_compatibility CHECK (user_id = author_id AND content = body);

CREATE TABLE IF NOT EXISTS public.saved_theses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  thesis_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- An existing saved_theses implementation is reused only if its shape agrees.
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'saved_theses'
      AND ((column_name IN ('id','user_id','thesis_id') AND data_type = 'uuid' AND is_nullable = 'NO')
        OR (column_name = 'created_at' AND data_type = 'timestamp with time zone' AND is_nullable = 'NO'))) <> 4
  THEN RAISE EXCEPTION 'Existing saved_theses is incompatible. No records have been changed.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.saved_theses'::regclass AND contype = 'p'
        AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
          WHERE attrelid = 'public.saved_theses'::regclass AND attname = 'id')])
  THEN RAISE EXCEPTION 'saved_theses must have its existing primary key on id.'; END IF;
END $$;
ALTER TABLE public.saved_theses ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN created_at SET DEFAULT now();
DO $$
DECLARE owner_att smallint; thesis_att smallint;
BEGIN
  SELECT attnum INTO owner_att FROM pg_attribute WHERE attrelid = 'public.saved_theses'::regclass AND attname = 'user_id';
  SELECT attnum INTO thesis_att FROM pg_attribute WHERE attrelid = 'public.saved_theses'::regclass AND attname = 'thesis_id';
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.saved_theses'::regclass
    AND contype = 'u' AND array_length(conkey,1) = 2 AND conkey @> ARRAY[owner_att,thesis_att]) THEN
    ALTER TABLE public.saved_theses ADD CONSTRAINT thesis_arch_saved_unique UNIQUE (user_id, thesis_id);
  END IF;
END $$;

-- Preserve existing matching FKs. Conflicting FKs or orphan rows abort, not repair.
CREATE FUNCTION thesis_private.ensure_fk(tbl regclass, col name, dest regclass, fk_name name)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE source_att smallint; target_att smallint; existing_fk record;
BEGIN
  SELECT attnum INTO STRICT source_att FROM pg_catalog.pg_attribute WHERE attrelid = tbl AND attname = col;
  SELECT attnum INTO STRICT target_att FROM pg_catalog.pg_attribute WHERE attrelid = dest AND attname = 'id';
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = tbl AND contype = 'f'
    AND conkey = ARRAY[source_att] AND (confrelid <> dest OR confkey <> ARRAY[target_att]))
  THEN RAISE EXCEPTION 'Conflicting foreign key on %.%', tbl, col; END IF;
  FOR existing_fk IN SELECT conname FROM pg_catalog.pg_constraint WHERE conrelid = tbl AND contype = 'f'
    AND conkey = ARRAY[source_att] AND confrelid = dest AND confkey = ARRAY[target_att] AND NOT convalidated LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s VALIDATE CONSTRAINT %I',tbl,existing_fk.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = tbl AND contype = 'f'
    AND conkey = ARRAY[source_att] AND confrelid = dest AND confkey = ARRAY[target_att] AND convalidated)
  THEN
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s(id) ON DELETE RESTRICT',
      tbl, fk_name, col, dest);
  END IF;
END $$;
REVOKE ALL ON FUNCTION thesis_private.ensure_fk(regclass,name,regclass,name) FROM PUBLIC, anon, authenticated;

-- A private trigger function is not exposed through the Data API.
-- Generated usernames avoid email addresses and never claim a supplied user's name.
CREATE FUNCTION thesis_private.create_profile(new_id uuid, metadata jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE candidate text; display text; inserted_id uuid; attempt integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = new_id) THEN RETURN; END IF;
  display := left(coalesce(nullif(btrim(metadata->>'display_name'),''),
    nullif(btrim(metadata->>'full_name'),''), 'THESIS member'),60);
  LOOP
    candidate := 'user_' || left(md5(new_id::text || ':' || attempt::text),19);
    INSERT INTO public.profiles (id,username,display_name,onboarding_completed)
      VALUES (new_id,candidate,display,false) ON CONFLICT DO NOTHING RETURNING id INTO inserted_id;
    IF inserted_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.profiles WHERE id = new_id) THEN RETURN; END IF;
    attempt := attempt + 1;
    IF attempt >= 100 THEN RAISE EXCEPTION 'Could not allocate a unique profile username'; END IF;
  END LOOP;
END $$;
CREATE FUNCTION thesis_private.on_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM thesis_private.create_profile(NEW.id,NEW.raw_user_meta_data);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.create_profile(uuid,jsonb), thesis_private.on_signup() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER thesis_arch_on_signup AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION thesis_private.on_signup();
-- Add profiles only for existing users who have none. Existing usernames/bios stay intact.
SELECT thesis_private.create_profile(id,raw_user_meta_data) FROM auth.users;

SELECT thesis_private.ensure_fk('public.profiles','id','auth.users','thesis_arch_profile_account_fk');
SELECT thesis_private.ensure_fk('public.theses','author_id','public.profiles','thesis_arch_author_fk');
SELECT thesis_private.ensure_fk('public.theses','user_id','public.profiles','thesis_arch_user_fk');
SELECT thesis_private.ensure_fk('public.thesis_updates','author_id','public.profiles','thesis_arch_update_author_fk');
SELECT thesis_private.ensure_fk('public.thesis_updates','user_id','public.profiles','thesis_arch_update_user_fk');
SELECT thesis_private.ensure_fk('public.thesis_updates','thesis_id','public.theses','thesis_arch_update_thesis_fk');
SELECT thesis_private.ensure_fk('public.thesis_comments','author_id','public.profiles','thesis_arch_comment_author_fk');
SELECT thesis_private.ensure_fk('public.thesis_comments','thesis_id','public.theses','thesis_arch_comment_thesis_fk');
SELECT thesis_private.ensure_fk('public.thesis_votes','user_id','auth.users','thesis_arch_vote_user_fk');
SELECT thesis_private.ensure_fk('public.thesis_votes','thesis_id','public.theses','thesis_arch_vote_thesis_fk');
SELECT thesis_private.ensure_fk('public.saved_theses','user_id','public.profiles','thesis_arch_saved_user_fk');
SELECT thesis_private.ensure_fk('public.saved_theses','thesis_id','public.theses','thesis_arch_saved_thesis_fk');

CREATE FUNCTION thesis_private.sync_thesis_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.author_id IS NOT NULL AND NEW.user_id IS NOT NULL AND NEW.author_id <> NEW.user_id
  THEN RAISE EXCEPTION 'Conflicting author identifiers'; END IF;
  NEW.author_id := coalesce(NEW.author_id,NEW.user_id); NEW.user_id := NEW.author_id;
  IF NEW.asset IS NOT NULL AND NEW.asset_name IS NOT NULL AND NEW.asset <> NEW.asset_name
  THEN RAISE EXCEPTION 'Conflicting asset names'; END IF;
  NEW.asset := coalesce(NEW.asset,NEW.asset_name); NEW.asset_name := NEW.asset;
  IF NEW.position IS NOT NULL AND NEW.direction IS NOT NULL AND lower(NEW.position) <> NEW.direction
  THEN RAISE EXCEPTION 'Conflicting prediction directions'; END IF;
  NEW.position := coalesce(NEW.position,CASE NEW.direction WHEN 'bullish' THEN 'Bullish' WHEN 'bearish' THEN 'Bearish' END);
  NEW.direction := lower(NEW.position);
  IF NEW.horizon IS NOT NULL AND NEW.time_horizon IS NOT NULL AND NEW.horizon <> NEW.time_horizon
  THEN RAISE EXCEPTION 'Conflicting time horizons'; END IF;
  NEW.horizon := coalesce(NEW.horizon,NEW.time_horizon); NEW.time_horizon := NEW.horizon;
  IF NEW.target_price IS NOT NULL THEN
    IF NEW.target IS NOT NULL AND (NEW.target !~ '^[0-9]+(\.[0-9]+)?$' OR NEW.target::numeric <> NEW.target_price)
    THEN RAISE EXCEPTION 'Conflicting target prices'; END IF;
    NEW.target := coalesce(NEW.target,NEW.target_price::text);
  ELSIF NEW.target ~ '^[0-9]+(\.[0-9]+)?$' THEN NEW.target_price := NEW.target::numeric;
  END IF;
  IF NEW.evidence_url IS NOT NULL THEN
    IF cardinality(NEW.evidence) > 0 AND NEW.evidence[1] <> NEW.evidence_url
    THEN RAISE EXCEPTION 'Conflicting evidence links'; END IF;
    IF coalesce(cardinality(NEW.evidence),0) = 0 THEN NEW.evidence := ARRAY[NEW.evidence_url]; END IF;
  END IF;
  NEW.evidence_url := NEW.evidence[1];
  NEW.created_at := now();
  RETURN NEW;
END $$;
-- Alphabetical ordering is important: normalize BEFORE the existing author trigger.
CREATE TRIGGER aa_thesis_arch_sync BEFORE INSERT ON public.theses
  FOR EACH ROW EXECUTE FUNCTION thesis_private.sync_thesis_insert();

CREATE FUNCTION thesis_private.protect_compatibility() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.user_id,NEW.asset_name,NEW.direction,NEW.time_horizon,NEW.target_price,NEW.evidence_url)
    IS DISTINCT FROM (OLD.user_id,OLD.asset_name,OLD.direction,OLD.time_horizon,OLD.target_price,OLD.evidence_url)
  THEN RAISE EXCEPTION 'Original published thesis fields are immutable'; END IF;
  IF (NEW.resolved_at,NEW.resolution) IS DISTINCT FROM (OLD.resolved_at,OLD.resolution) THEN
    NEW.status := CASE WHEN NEW.resolved_at IS NOT NULL THEN 'resolved' ELSE 'published' END;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Status changes require a resolution change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER thesis_arch_immutable BEFORE UPDATE ON public.theses
  FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_compatibility();

CREATE FUNCTION thesis_private.sync_update_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.author_id IS NOT NULL AND NEW.user_id IS NOT NULL AND NEW.author_id <> NEW.user_id
  THEN RAISE EXCEPTION 'Conflicting update author identifiers'; END IF;
  NEW.author_id := coalesce(NEW.author_id,NEW.user_id); NEW.user_id := NEW.author_id;
  IF NEW.body IS NOT NULL AND NEW.content IS NOT NULL AND NEW.body <> NEW.content
  THEN RAISE EXCEPTION 'Conflicting update content'; END IF;
  NEW.body := coalesce(NEW.body,NEW.content); NEW.content := NEW.body;
  NEW.created_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER thesis_arch_update_sync BEFORE INSERT ON public.thesis_updates
  FOR EACH ROW EXECUTE FUNCTION thesis_private.sync_update_insert();

CREATE FUNCTION thesis_private.stamp_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.created_at := now(); ELSE NEW.created_at := OLD.created_at; END IF;
  IF TG_TABLE_NAME = 'profiles' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER thesis_arch_profile_stamp BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
CREATE TRIGGER thesis_arch_saved_stamp BEFORE INSERT OR UPDATE ON public.saved_theses
  FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
CREATE TRIGGER thesis_arch_vote_stamp BEFORE INSERT OR UPDATE ON public.thesis_votes
  FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA thesis_private FROM PUBLIC, anon, authenticated;

CREATE INDEX thesis_arch_latest ON public.theses (created_at DESC,id DESC);
CREATE INDEX thesis_arch_ticker ON public.theses (ticker,created_at DESC,id DESC);
CREATE INDEX thesis_arch_author ON public.theses (author_id,created_at DESC,id DESC);
CREATE INDEX thesis_arch_user ON public.theses (user_id,created_at DESC,id DESC);
CREATE INDEX thesis_arch_saved_feed ON public.saved_theses (user_id,created_at DESC,id DESC);
CREATE INDEX thesis_arch_saved_thesis ON public.saved_theses (thesis_id);
CREATE INDEX thesis_arch_updates_feed ON public.thesis_updates (thesis_id,created_at,id);
CREATE INDEX thesis_arch_updates_author ON public.thesis_updates (author_id);
CREATE INDEX thesis_arch_updates_user ON public.thesis_updates (user_id);
CREATE INDEX thesis_arch_comments_author ON public.thesis_comments (author_id);
CREATE INDEX thesis_arch_comments_feed ON public.thesis_comments (thesis_id,created_at,id);
CREATE INDEX thesis_arch_votes_user ON public.thesis_votes (user_id);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.theses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.thesis_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.thesis_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.thesis_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_theses ENABLE ROW LEVEL SECURITY;

-- Keep existing Stage B policies. Restrictive guards also constrain any other
-- permissive policies, so an old permissive rule cannot bypass ownership.
CREATE POLICY thesis_arch_published_read ON public.theses AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (status IN ('published','resolved'));
CREATE POLICY thesis_arch_publish_own ON public.theses AS RESTRICTIVE
  FOR INSERT TO anon,authenticated WITH CHECK (
    (SELECT auth.uid()) = user_id AND user_id = author_id AND NOT is_demo
    AND status = 'published' AND resolved_at IS NULL AND resolution IS NULL
  );
CREATE POLICY thesis_arch_profile_owner ON public.profiles AS RESTRICTIVE
  FOR UPDATE TO anon,authenticated USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY thesis_arch_update_owner ON public.thesis_updates AS RESTRICTIVE
  FOR INSERT TO anon,authenticated WITH CHECK (
    (SELECT auth.uid()) = user_id AND user_id = author_id
    AND EXISTS (SELECT 1 FROM public.theses t
      WHERE t.id = thesis_id AND t.user_id = (SELECT auth.uid()))
  );
CREATE POLICY thesis_arch_saved_guard ON public.saved_theses AS RESTRICTIVE
  FOR ALL TO anon,authenticated USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY thesis_arch_saved_own ON public.saved_theses
  FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- Explicit Data API grants; removal of TRUNCATE/DDL privileges preserves RLS.
REVOKE ALL ON public.profiles,public.theses,public.thesis_updates,
  public.thesis_comments,public.thesis_votes,public.saved_theses FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.profiles,public.theses,public.thesis_updates,public.thesis_comments TO anon,authenticated;
GRANT INSERT,UPDATE ON public.profiles TO authenticated;
GRANT INSERT ON public.theses,public.thesis_updates,public.thesis_comments TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.thesis_votes,public.saved_theses TO authenticated;
-- Existing aggregate RPCs remain available, with no access to individual voters.
GRANT EXECUTE ON FUNCTION public.thesis_vote_counts(uuid),public.thesis_vote_totals(uuid[]) TO anon,authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
