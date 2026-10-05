-- Step 2A: edition/access foundation only. No payments or checkout are enabled.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.profile_featured_theses') IS NULL OR to_regclass('storage.objects') IS NULL THEN
  RAISE EXCEPTION 'Apply existing dashboard and storage migrations first'; END IF;
 IF to_regnamespace('thesis_commerce') IS NOT NULL OR to_regclass('public.research_versions') IS NOT NULL
 OR to_regclass('public.research_offers') IS NOT NULL OR to_regclass('public.research_entitlements') IS NOT NULL
 OR EXISTS(SELECT 1 FROM storage.buckets WHERE id='research-premium-images') THEN
  RAISE EXCEPTION 'Monetization objects already exist: inspect without overwriting'; END IF;
 IF (SELECT count(*) FROM pg_proc p WHERE
 (p.oid IN (to_regprocedure('public.set_thesis_author()'),to_regprocedure('public.set_comment_author()')) AND p.prosrc LIKE '%public.profiles%') OR
 (p.oid IN (to_regprocedure('public.thesis_vote_counts(uuid)'),to_regprocedure('public.thesis_vote_totals(uuid[])')) AND p.prosrc LIKE '%public.thesis_votes%'))<>4 THEN
 RAISE EXCEPTION 'Legacy author/vote definitions differ from audit; inspect before hardening'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass) THEN
  RAISE EXCEPTION 'Storage RLS is required'; END IF;
END $$;
-- These legacy functions already fully qualify their table references.
ALTER FUNCTION public.set_thesis_author() SET search_path='';
ALTER FUNCTION public.set_comment_author() SET search_path='';
ALTER FUNCTION public.protect_thesis_content() SET search_path='';
ALTER FUNCTION public.thesis_vote_counts(uuid) SET search_path='';
ALTER FUNCTION public.thesis_vote_totals(uuid[]) SET search_path='';
REVOKE ALL ON FUNCTION public.set_thesis_author(),public.set_comment_author(),public.protect_thesis_content() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.thesis_vote_counts(uuid),public.thesis_vote_totals(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_vote_counts(uuid),public.thesis_vote_totals(uuid[]) TO anon,authenticated;
ALTER POLICY featured_public ON public.profile_featured_theses USING (
 EXISTS(SELECT 1 FROM public.theses t WHERE t.id=profile_featured_theses.thesis_id
 AND t.author_id=profile_featured_theses.user_id AND NOT t.is_demo AND t.status IN ('published','resolved')));

CREATE SCHEMA thesis_commerce;
REVOKE ALL ON SCHEMA thesis_commerce FROM PUBLIC;
GRANT USAGE ON SCHEMA thesis_commerce TO anon,authenticated,service_role;
CREATE TABLE public.research_versions (
 id uuid PRIMARY KEY, thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 edition integer NOT NULL CHECK(edition>0), change_summary text NOT NULL CHECK(length(change_summary)<=1000),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(thesis_id,edition), UNIQUE(id,creator_id)
);
CREATE INDEX research_versions_creator ON public.research_versions(creator_id,created_at DESC);
CREATE TABLE thesis_commerce.version_content (
 version_id uuid PRIMARY KEY REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 content text NOT NULL CHECK(length(trim(content)) BETWEEN 40 AND 50000),
 image_paths text[] NOT NULL DEFAULT '{}' CHECK(cardinality(image_paths)<=10 AND (cardinality(image_paths)=0 OR array_ndims(image_paths)=1))
);
CREATE TABLE thesis_commerce.approved_assets (
 id text PRIMARY KEY, network text NOT NULL CHECK(network IN ('solana','base')),
 symbol text NOT NULL, token_address text NOT NULL, decimals integer NOT NULL CHECK(decimals BETWEEN 0 AND 18),
 enabled boolean NOT NULL DEFAULT true, UNIQUE(network,token_address)
);
-- Official native mainnet USDC identifiers; configuration, not financial activity.
INSERT INTO thesis_commerce.approved_assets VALUES
 ('solana-usdc','solana','USDC','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',6,true),
 ('base-usdc','base','USDC','0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',6,true);
CREATE TABLE public.research_offers (
 id uuid PRIMARY KEY, version_id uuid NOT NULL, creator_id uuid NOT NULL,
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 1000),
 asset_id text NOT NULL REFERENCES thesis_commerce.approved_assets(id) ON DELETE RESTRICT,
 amount_atomic numeric(16,0) NOT NULL CHECK(amount_atomic BETWEEN 1 AND 9007199254740991),
 platform_fee_bps integer NOT NULL DEFAULT 1000 CHECK(platform_fee_bps=1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(version_id,creator_id) REFERENCES public.research_versions(id,creator_id) ON DELETE RESTRICT
);
CREATE INDEX research_offers_version ON public.research_offers(version_id);
CREATE INDEX research_offers_creator ON public.research_offers(creator_id,created_at DESC);
CREATE TABLE public.research_entitlements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 version_id uuid NOT NULL REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 source text NOT NULL CHECK(source IN ('backend','creator_update')),
 source_entitlement_id uuid REFERENCES public.research_entitlements(id) ON DELETE RESTRICT,
 backend_reference text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(buyer_id,version_id),
 CHECK((source='backend' AND source_entitlement_id IS NULL AND backend_reference IS NOT NULL AND length(trim(backend_reference)) BETWEEN 1 AND 200)
 OR (source='creator_update' AND source_entitlement_id IS NOT NULL AND backend_reference IS NULL))
);
CREATE INDEX research_entitlements_version ON public.research_entitlements(version_id);
CREATE INDEX research_entitlements_buyer ON public.research_entitlements(buyer_id,created_at DESC);
ALTER TABLE public.research_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.version_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.approved_assets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_versions,public.research_offers,public.research_entitlements,
 thesis_commerce.version_content,thesis_commerce.approved_assets FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.research_versions,public.research_offers TO anon,authenticated;
GRANT SELECT ON public.research_entitlements TO authenticated;
-- Later verified backend only. There is no public grant/payment RPC in this stage.
GRANT SELECT,INSERT ON public.research_entitlements TO service_role;
CREATE POLICY research_versions_public ON public.research_versions FOR SELECT TO anon,authenticated USING (
 EXISTS(SELECT 1 FROM public.theses t WHERE t.id=research_versions.thesis_id AND t.author_id=research_versions.creator_id AND NOT t.is_demo AND t.status IN ('published','resolved')));
CREATE POLICY research_offers_public ON public.research_offers FOR SELECT TO anon,authenticated USING (
 EXISTS(SELECT 1 FROM public.research_versions v WHERE v.id=research_offers.version_id));
CREATE POLICY research_entitlements_owner ON public.research_entitlements FOR SELECT TO authenticated USING(buyer_id=(SELECT auth.uid()));
CREATE FUNCTION thesis_commerce.immutable_record() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Research editions, offers and lifetime access records are immutable'; END $$;
REVOKE ALL ON FUNCTION thesis_commerce.immutable_record() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER research_versions_immutable BEFORE UPDATE OR DELETE ON public.research_versions FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER research_content_immutable BEFORE UPDATE OR DELETE ON thesis_commerce.version_content FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER research_offers_immutable BEFORE UPDATE OR DELETE ON public.research_offers FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER research_access_immutable BEFORE UPDATE OR DELETE ON public.research_entitlements FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();

CREATE FUNCTION thesis_commerce.can_read_version(_version_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.research_versions v WHERE v.id=_version_id
 AND (v.creator_id=auth.uid() OR EXISTS(SELECT 1 FROM public.research_entitlements e WHERE e.version_id=v.id AND e.buyer_id=auth.uid())))
$$;
CREATE FUNCTION thesis_commerce.create_version(_id uuid,_thesis_id uuid,_summary text,_content text,_images text[]) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing record; path text; metadata jsonb; next_edition integer;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to publish research'; END IF;
 PERFORM 1 FROM public.theses t WHERE t.id=_thesis_id AND t.author_id=auth.uid() AND NOT t.is_demo AND t.status IN ('published','resolved') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Research must belong to your published thesis'; END IF;
 SELECT v.*,c.content,c.image_paths INTO existing FROM public.research_versions v JOIN thesis_commerce.version_content c ON c.version_id=v.id WHERE v.id=_id;
 IF FOUND THEN
  IF existing.thesis_id=_thesis_id AND existing.creator_id=auth.uid() AND existing.change_summary IS NOT DISTINCT FROM _summary
   AND existing.content IS NOT DISTINCT FROM _content AND existing.image_paths IS NOT DISTINCT FROM _images THEN RETURN _id; END IF;
  RAISE EXCEPTION 'Edition request ID already used';
 END IF;
 IF _images IS NULL OR cardinality(_images)>10 OR cardinality(_images)<>(SELECT count(DISTINCT p) FROM unnest(_images) p) THEN RAISE EXCEPTION 'Invalid analysis images'; END IF;
 FOREACH path IN ARRAY _images LOOP
  IF path !~ ('^'||auth.uid()::text||'/'||_id::text||'/[a-f0-9-]{36}\.png$') THEN RAISE EXCEPTION 'Use your own edition images'; END IF;
  SELECT o.metadata INTO metadata FROM storage.objects o WHERE o.bucket_id='research-premium-images' AND o.name=path AND o.owner_id=auth.uid()::text FOR SHARE;
  IF NOT FOUND OR metadata->>'mimetype' IS DISTINCT FROM 'image/png' OR coalesce((metadata->>'size')::bigint,0) NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Missing or invalid analysis image'; END IF;
 END LOOP;
 SELECT coalesce(max(v.edition),0)+1 INTO next_edition FROM public.research_versions v WHERE v.thesis_id=_thesis_id;
 INSERT INTO public.research_versions(id,thesis_id,creator_id,edition,change_summary) VALUES(_id,_thesis_id,auth.uid(),next_edition,_summary);
 INSERT INTO thesis_commerce.version_content VALUES(_id,_content,_images);
 RETURN _id;
END $$;
CREATE FUNCTION thesis_commerce.read_version(_version_id uuid) RETURNS TABLE(content text,image_paths text[])
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT thesis_commerce.can_read_version(_version_id) THEN RAISE EXCEPTION 'You do not have access to this research edition'; END IF;
 RETURN QUERY SELECT c.content,c.image_paths FROM thesis_commerce.version_content c WHERE c.version_id=_version_id;
END $$;
CREATE FUNCTION thesis_commerce.create_offer(_id uuid,_version_id uuid,_description text,_asset_id text,_amount_atomic text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.research_offers;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.research_versions v WHERE v.id=_version_id AND v.creator_id=auth.uid()) THEN RAISE EXCEPTION 'Offer must reference your own edition'; END IF;
 IF _amount_atomic IS NULL OR _amount_atomic !~ '^[1-9][0-9]{0,15}$' THEN RAISE EXCEPTION 'Price must use positive integer atomic units within the supported range'; END IF;
 IF _amount_atomic::numeric>9007199254740991 THEN RAISE EXCEPTION 'Price exceeds supported atomic units'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.approved_assets a WHERE a.id=_asset_id AND a.enabled) THEN RAISE EXCEPTION 'Stablecoin is not approved'; END IF;
 SELECT * INTO existing FROM public.research_offers WHERE id=_id;
 IF FOUND THEN
  IF existing.version_id=_version_id AND existing.creator_id=auth.uid() AND existing.description IS NOT DISTINCT FROM _description AND existing.asset_id=_asset_id AND existing.amount_atomic=_amount_atomic::numeric THEN RETURN _id; END IF;
  RAISE EXCEPTION 'Offer request ID already used'; END IF;
 INSERT INTO public.research_offers(id,version_id,creator_id,description,asset_id,amount_atomic) VALUES(_id,_version_id,auth.uid(),_description,_asset_id,_amount_atomic::numeric);
 RETURN _id;
END $$;
CREATE FUNCTION thesis_commerce.grant_update(_version_id uuid,_from_version_id uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE granted integer;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.research_versions newer JOIN public.research_versions older ON newer.thesis_id=older.thesis_id
 WHERE newer.id=_version_id AND older.id=_from_version_id AND newer.creator_id=auth.uid() AND older.creator_id=auth.uid() AND newer.edition>older.edition) THEN
 RAISE EXCEPTION 'Grant only a later edition of your own research'; END IF;
 INSERT INTO public.research_entitlements(buyer_id,version_id,source,source_entitlement_id)
 SELECT e.buyer_id,_version_id,'creator_update',e.id FROM public.research_entitlements e WHERE e.version_id=_from_version_id
 ON CONFLICT(buyer_id,version_id) DO NOTHING;
 GET DIAGNOSTICS granted=ROW_COUNT; RETURN granted;
END $$;
CREATE FUNCTION thesis_commerce.can_read_image(_name text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM thesis_commerce.version_content c WHERE c.image_paths @> ARRAY[_name] AND thesis_commerce.can_read_version(c.version_id))
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA thesis_commerce FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.can_read_image(text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.create_version(uuid,uuid,text,text,text[]),thesis_commerce.read_version(uuid),
 thesis_commerce.create_offer(uuid,uuid,text,text,text),thesis_commerce.grant_update(uuid,uuid) TO authenticated;
CREATE FUNCTION public.create_research_version(_id uuid,_thesis_id uuid,_summary text,_content text,_images text[] DEFAULT '{}') RETURNS uuid
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.create_version(_id,_thesis_id,_summary,_content,_images) $$;
CREATE FUNCTION public.read_research_version(_version_id uuid) RETURNS TABLE(content text,image_paths text[])
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.read_version(_version_id) $$;
CREATE FUNCTION public.create_research_offer(_id uuid,_version_id uuid,_description text,_asset_id text,_amount_atomic text) RETURNS uuid
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.create_offer(_id,_version_id,_description,_asset_id,_amount_atomic) $$;
CREATE FUNCTION public.grant_research_update(_version_id uuid,_from_version_id uuid) RETURNS integer
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.grant_update(_version_id,_from_version_id) $$;
REVOKE ALL ON FUNCTION public.create_research_version(uuid,uuid,text,text,text[]),public.read_research_version(uuid),
 public.create_research_offer(uuid,uuid,text,text,text),public.grant_research_update(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_research_version(uuid,uuid,text,text,text[]),public.read_research_version(uuid),
 public.create_research_offer(uuid,uuid,text,text,text),public.grant_research_update(uuid,uuid) TO authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('research-premium-images','research-premium-images',false,5242880,ARRAY['image/png']);
CREATE POLICY premium_images_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING (
 bucket_id<>'research-premium-images' OR (auth.uid() IS NOT NULL AND owner_id=auth.uid()::text AND (storage.foldername(name))[1]=auth.uid()::text)
 OR thesis_commerce.can_read_image(name));
CREATE POLICY premium_images_read ON storage.objects FOR SELECT TO authenticated USING (
 bucket_id='research-premium-images' AND ((owner_id=auth.uid()::text AND (storage.foldername(name))[1]=auth.uid()::text) OR thesis_commerce.can_read_image(name)));
CREATE POLICY premium_images_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated WITH CHECK (
 bucket_id<>'research-premium-images' OR (auth.uid() IS NOT NULL AND owner_id=auth.uid()::text AND name ~ ('^'||auth.uid()::text||'/[a-f0-9-]{36}/[a-f0-9-]{36}\.png$')));
CREATE POLICY premium_images_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK (
 bucket_id='research-premium-images' AND owner_id=auth.uid()::text AND name ~ ('^'||auth.uid()::text||'/[a-f0-9-]{36}/[a-f0-9-]{36}\.png$'));
CREATE POLICY premium_images_no_replace ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated USING(bucket_id<>'research-premium-images') WITH CHECK(bucket_id<>'research-premium-images');
CREATE POLICY premium_images_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated USING(bucket_id<>'research-premium-images');
-- Retain grant lineage even for privileged backend writers.
CREATE FUNCTION thesis_commerce.entitlement_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.source='creator_update' AND NOT EXISTS(
 SELECT 1 FROM public.research_entitlements e JOIN public.research_versions prior ON prior.id=e.version_id
 JOIN public.research_versions newer ON newer.thesis_id=prior.thesis_id
 WHERE e.id=NEW.source_entitlement_id AND e.buyer_id=NEW.buyer_id AND newer.id=NEW.version_id
 AND newer.creator_id=prior.creator_id AND newer.edition>prior.edition) THEN
 RAISE EXCEPTION 'Update access must descend from the same buyer and research'; END IF;
 NEW.created_at:=now(); RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.entitlement_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER research_entitlement_lineage BEFORE INSERT ON public.research_entitlements FOR EACH ROW EXECUTE FUNCTION thesis_commerce.entitlement_guard();
CREATE FUNCTION thesis_commerce.asset_identity_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.id,NEW.network,NEW.symbol,NEW.token_address,NEW.decimals) IS DISTINCT FROM (OLD.id,OLD.network,OLD.symbol,OLD.token_address,OLD.decimals) THEN
 RAISE EXCEPTION 'Approved asset identity is immutable; add a new asset instead'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.asset_identity_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER approved_asset_identity BEFORE UPDATE OR DELETE ON thesis_commerce.approved_assets FOR EACH ROW EXECUTE FUNCTION thesis_commerce.asset_identity_guard();
CREATE FUNCTION thesis_commerce.list_assets() RETURNS TABLE(id text,network text,symbol text,token_address text,decimals integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,a.network,a.symbol,a.token_address,a.decimals FROM thesis_commerce.approved_assets a WHERE a.enabled ORDER BY a.id
$$;
REVOKE ALL ON FUNCTION thesis_commerce.list_assets() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.list_assets() TO anon,authenticated;
CREATE FUNCTION public.research_payment_assets() RETURNS TABLE(id text,network text,symbol text,token_address text,decimals integer)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.list_assets() $$;
REVOKE ALL ON FUNCTION public.research_payment_assets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.research_payment_assets() TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
