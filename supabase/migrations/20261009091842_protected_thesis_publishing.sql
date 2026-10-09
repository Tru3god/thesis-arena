-- Protected original publications; preserve every existing Free thesis.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.research_access_types') IS NULL THEN RAISE EXCEPTION 'Apply Inner Thesians foundation first'; END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='access_type') THEN RAISE EXCEPTION 'Protected publishing already exists; inspect before applying'; END IF;
END $$;
ALTER TABLE public.theses ADD COLUMN access_type text NOT NULL DEFAULT 'free' CHECK(access_type IN ('free','premium','super')),
 ADD COLUMN protected_version_id uuid REFERENCES public.research_versions(id) DEFERRABLE INITIALLY DEFERRED,
 ADD COLUMN unlock_price_atomic bigint CHECK(unlock_price_atomic BETWEEN 100000 AND 10000000000 AND unlock_price_atomic%10=0);
ALTER TABLE public.theses ADD CONSTRAINT thesis_access_shape CHECK(
 (access_type='free' AND protected_version_id IS NULL AND unlock_price_atomic IS NULL)
 OR (access_type='premium' AND protected_version_id=id AND unlock_price_atomic IS NOT NULL)
 OR (access_type='super' AND protected_version_id=id AND unlock_price_atomic IS NULL));
-- Super publication access applies to every attached edition, including legacy
-- edition APIs that otherwise default a new version to Premium.
CREATE OR REPLACE FUNCTION thesis_commerce.can_read_version(_version_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.research_versions v JOIN public.theses t ON t.id=v.thesis_id LEFT JOIN public.research_access_types a ON a.version_id=v.id
 WHERE v.id=_version_id AND NOT t.is_demo AND t.status IN ('published','resolved') AND
 ((t.access_type<>'super' AND a.access_type='free') OR (auth.uid() IS NOT NULL AND (v.creator_id=auth.uid() OR thesis_commerce.is_inner_thesian(v.creator_id)
 OR (t.access_type<>'super' AND coalesce(a.access_type,'premium')='premium' AND EXISTS(SELECT 1 FROM public.research_entitlements e WHERE e.version_id=v.id AND e.buyer_id=auth.uid()))))))
$$;
CREATE OR REPLACE FUNCTION thesis_commerce.research_purchase_type_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.research_access_types a WHERE a.version_id=NEW.version_id AND a.access_type<>'premium') OR EXISTS(SELECT 1 FROM public.research_versions v JOIN public.theses t ON t.id=v.thesis_id WHERE v.id=NEW.version_id AND t.access_type='super') THEN RAISE EXCEPTION 'Only Premium Thesis editions permit purchase access'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION thesis_commerce.protected_publication_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.access_type,NEW.protected_version_id,NEW.unlock_price_atomic) IS DISTINCT FROM (OLD.access_type,OLD.protected_version_id,OLD.unlock_price_atomic) THEN RAISE EXCEPTION 'Published access and price are immutable'; END IF;
 IF NEW.access_type<>'free' AND (length(trim(NEW.reasoning)) NOT BETWEEN 40 AND 500 OR NEW.invalidation<>'Full invalidation criteria are available with this research.' OR NEW.target IS NOT NULL OR NEW.target_price IS NOT NULL OR cardinality(NEW.evidence)>0 OR NEW.evidence_url IS NOT NULL OR cardinality(NEW.image_paths)>0 OR NEW.settlement_rule IS NOT NULL OR NEW.is_demo) THEN RAISE EXCEPTION 'Paid publications must contain only a public preview'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_protected_publication_guard BEFORE INSERT OR UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_commerce.protected_publication_guard();
CREATE FUNCTION thesis_commerce.protected_publication_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.access_type<>'free' AND NOT EXISTS(SELECT 1 FROM public.research_versions v JOIN public.research_access_types a ON a.version_id=v.id JOIN thesis_commerce.version_content c ON c.version_id=v.id
 WHERE v.id=NEW.protected_version_id AND v.thesis_id=NEW.id AND v.creator_id=NEW.author_id AND a.access_type=NEW.access_type
 AND jsonb_typeof(c.content::jsonb)='object' AND c.content::jsonb->>'format'='thesis-original-v1') THEN RAISE EXCEPTION 'Private original must be published atomically'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER protected_publication_complete AFTER INSERT ON public.theses DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION thesis_commerce.protected_publication_complete();
CREATE FUNCTION thesis_commerce.can_read_publication(_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.theses t WHERE t.id=_id AND NOT t.is_demo AND t.status IN ('published','resolved') AND (t.access_type='free' OR thesis_commerce.can_read_version(t.protected_version_id)))
$$;
-- Paid discussion/update bodies cannot leak through permissive legacy policies.
CREATE POLICY protected_updates_read ON public.thesis_updates AS RESTRICTIVE FOR SELECT TO anon,authenticated USING(thesis_commerce.can_read_publication(thesis_id));
CREATE POLICY protected_comments_read ON public.thesis_comments AS RESTRICTIVE FOR SELECT TO anon,authenticated USING(thesis_commerce.can_read_publication(thesis_id));
CREATE POLICY protected_comments_write ON public.thesis_comments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(thesis_commerce.can_read_publication(thesis_id));
-- Reuse the private thesis-images bucket. Paid paths never enter public.theses.
-- Keep the existing restrictive policy's non-thesis bucket branch unchanged.
-- A RESTRICTIVE policy is an AND guard, not an independent read grant: other
-- buckets still need their own permissive SELECT policy. The companion
-- permissive thesis_images_read policy below only allows thesis-images objects.
-- The isolated test asserts identical unrelated-bucket access before/after.
ALTER POLICY thesis_images_read_guard ON storage.objects USING (
 bucket_id<>'thesis-images' OR (owner_id=(SELECT auth.uid()::text) AND (storage.foldername(name))[1]=(SELECT auth.uid()::text))
 OR EXISTS(SELECT 1 FROM public.theses t WHERE NOT t.is_demo AND t.status IN ('published','resolved') AND t.image_paths @> ARRAY[name]) OR thesis_commerce.can_read_image(name));
ALTER POLICY thesis_images_read ON storage.objects USING (
 bucket_id='thesis-images' AND ((owner_id=(SELECT auth.uid()::text) AND (storage.foldername(name))[1]=(SELECT auth.uid()::text))
 OR EXISTS(SELECT 1 FROM public.theses t WHERE NOT t.is_demo AND t.status IN ('published','resolved') AND t.image_paths @> ARRAY[name]) OR thesis_commerce.can_read_image(name)));
CREATE FUNCTION thesis_commerce.publish_protected(_id uuid,_data jsonb,_baseline jsonb) RETURNS TABLE(id uuid,slug text,created_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mode text:=_data->>'access_type'; preview text:=trim(_data->>'public_preview'); price bigint;
 original jsonb; images text[]; path text; metadata jsonb; prior public.theses; expiry timestamptz;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid()) THEN RAISE EXCEPTION 'Sign in and complete your profile'; END IF;
 IF mode IS NULL OR mode NOT IN ('premium','super') OR jsonb_typeof(_data)<>'object' THEN RAISE EXCEPTION 'Choose Premium or Super Thesis'; END IF;
 IF preview IS NULL OR length(preview) NOT BETWEEN 40 AND 500 OR length(trim(coalesce(_data->>'reasoning',''))) NOT BETWEEN 40 AND 4000 OR length(trim(coalesce(_data->>'invalidation',''))) NOT BETWEEN 10 AND 1000 OR length(coalesce(_data->>'target',''))>40 THEN RAISE EXCEPTION 'Invalid preview or analysis'; END IF;
 IF _data->>'settlement_rule' IS NOT NULL THEN RAISE EXCEPTION 'Automatic settlement currently requires a Free Thesis'; END IF;
 IF mode='premium' THEN
  IF coalesce(_data->>'unlock_price_atomic','') !~ '^[1-9][0-9]{0,10}$' THEN RAISE EXCEPTION 'Invalid USDC price'; END IF;
  price:=(_data->>'unlock_price_atomic')::bigint;
  IF price NOT BETWEEN 100000 AND 10000000000 OR price%10<>0 THEN RAISE EXCEPTION 'Invalid USDC price'; END IF;
 ELSIF _data->>'unlock_price_atomic' IS NOT NULL THEN RAISE EXCEPTION 'Super Thesis has no one-time price'; END IF;
 IF jsonb_typeof(coalesce(_data->'evidence','[]'::jsonb))<>'array' OR jsonb_array_length(coalesce(_data->'evidence','[]'::jsonb))>5 OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(_data->'evidence','[]'::jsonb)) e WHERE jsonb_typeof(e)<>'string' OR length(e#>>'{}')>300 OR (e#>>'{}') !~ '^https?://') THEN RAISE EXCEPTION 'Invalid supporting links'; END IF;
 IF jsonb_typeof(coalesce(_data->'image_paths','[]'::jsonb))<>'array' THEN RAISE EXCEPTION 'Invalid image attachments'; END IF;
 SELECT coalesce(array_agg(p),'{}') INTO images FROM jsonb_array_elements_text(coalesce(_data->'image_paths','[]'::jsonb)) p;
 IF cardinality(images)>10 OR cardinality(images)<>(SELECT count(DISTINCT p) FROM unnest(images) p) THEN RAISE EXCEPTION 'Invalid image attachments'; END IF;
 original:=jsonb_build_object('format','thesis-original-v1','reasoning',trim(_data->>'reasoning'),'invalidation',trim(_data->>'invalidation'),'target',coalesce(_data->>'target',''),'evidence',coalesce(_data->'evidence','[]'::jsonb));
 -- Serialize a publication ID across retries, including concurrent request retries.
 PERFORM pg_advisory_xact_lock(hashtextextended(_id::text,0));
 SELECT * INTO prior FROM public.theses t WHERE t.id=_id;
 IF FOUND THEN
  IF prior.author_id<>auth.uid() OR prior.access_type<>mode OR prior.reasoning<>preview OR prior.unlock_price_atomic IS DISTINCT FROM price
  OR prior.asset IS DISTINCT FROM _data->>'asset' OR prior.ticker IS DISTINCT FROM _data->>'ticker' OR prior.headline IS DISTINCT FROM _data->>'headline' OR prior.position IS DISTINCT FROM _data->>'position'
  OR prior.conviction IS DISTINCT FROM (_data->>'conviction')::int OR prior.horizon IS DISTINCT FROM _data->>'horizon'
  OR prior.market_token_id IS DISTINCT FROM _data->>'market_token_id' OR prior.market_identity IS DISTINCT FROM _data->'market_identity'
  OR (_data->>'deadline' IS NOT NULL AND prior.expires_at IS DISTINCT FROM (_data->>'deadline')::timestamptz)
  OR NOT EXISTS(SELECT 1 FROM thesis_commerce.version_content c WHERE c.version_id=prior.protected_version_id AND c.content::jsonb=original AND c.image_paths=images) THEN RAISE EXCEPTION 'Submission ID was already published with different content'; END IF;
  RETURN QUERY SELECT prior.id,prior.slug,prior.created_at; RETURN;
 END IF;
 FOREACH path IN ARRAY images LOOP
  IF path !~ ('^'||auth.uid()::text||'/'||_id::text||'/[a-f0-9-]{36}\.png$') THEN RAISE EXCEPTION 'Use your own publication images'; END IF;
  SELECT o.metadata INTO metadata FROM storage.objects o WHERE o.bucket_id='thesis-images' AND o.name=path AND o.owner_id=auth.uid()::text FOR SHARE;
  IF NOT FOUND OR metadata->>'mimetype' IS DISTINCT FROM 'image/png' OR coalesce((metadata->>'size')::bigint,0) NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Missing or invalid image'; END IF;
 END LOOP;
 expiry:=coalesce((_data->>'deadline')::timestamptz,now()+CASE _data->>'horizon' WHEN '1 month' THEN interval '1 month' WHEN '3 months' THEN interval '3 months' WHEN '6 months' THEN interval '6 months' WHEN '12 months' THEN interval '12 months' WHEN '18 months' THEN interval '18 months' WHEN '2 years' THEN interval '2 years' WHEN '2–3 years' THEN interval '3 years' WHEN '5 years' THEN interval '5 years' END);
 IF expiry IS NULL OR expiry<=now() THEN RAISE EXCEPTION 'Choose a future publication deadline'; END IF;
 INSERT INTO public.theses(id,slug,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,expires_at,invalidation,access_type,protected_version_id,unlock_price_atomic,market_token_id,market_identity,market_baseline)
 VALUES(_id,'thesis-'||_id,auth.uid(),_data->>'asset',_data->>'ticker',_data->>'position',_data->>'headline',preview,(_data->>'conviction')::integer,_data->>'horizon',expiry,'Full invalidation criteria are available with this research.',mode,_id,price,_data->>'market_token_id',_data->'market_identity',_baseline);
 INSERT INTO public.research_versions(id,thesis_id,creator_id,edition,change_summary) VALUES(_id,_id,auth.uid(),1,'Original publication');
 INSERT INTO thesis_commerce.version_content(version_id,content,image_paths) VALUES(_id,original::text,images);
 INSERT INTO public.research_access_types(version_id,access_type) VALUES(_id,mode);
 IF mode='premium' THEN PERFORM thesis_commerce.create_offer(_id,_id,'Lifetime access to this Premium Thesis version','solana-usdc',price::text); END IF;
 RETURN QUERY SELECT t.id,t.slug,t.created_at FROM public.theses t WHERE t.id=_id;
END $$;
CREATE FUNCTION thesis_commerce.original_offer_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.theses t WHERE t.protected_version_id=NEW.version_id AND (t.access_type<>'premium' OR NEW.id<>t.id OR NEW.creator_id<>t.author_id OR NEW.amount_atomic<>t.unlock_price_atomic OR NEW.asset_id<>'solana-usdc')) THEN RAISE EXCEPTION 'Protected original offer must match its immutable published price'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER original_offer_guard BEFORE INSERT ON public.research_offers FOR EACH ROW EXECUTE FUNCTION thesis_commerce.original_offer_guard();
CREATE FUNCTION thesis_commerce.read_protected(_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; body jsonb; images text[];
BEGIN
 SELECT * INTO t FROM public.theses WHERE id=_id AND access_type<>'free';
 IF NOT FOUND OR NOT thesis_commerce.can_read_version(t.protected_version_id) THEN RETURN NULL; END IF;
 SELECT c.content::jsonb,c.image_paths INTO body,images FROM thesis_commerce.version_content c WHERE c.version_id=t.protected_version_id;
 RETURN jsonb_build_object('body',body,'image_paths',images,
 'updates',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'text',u.body,'date',u.created_at) ORDER BY u.created_at,u.id),'[]') FROM public.thesis_updates u WHERE u.thesis_id=t.id),
 'comments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'text',c.body,'author',c.author_name,'handle',c.author_handle,'date',c.created_at) ORDER BY c.created_at,c.id),'[]') FROM public.thesis_comments c WHERE c.thesis_id=t.id));
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.protected_publication_guard(),thesis_commerce.protected_publication_complete(),thesis_commerce.can_read_publication(uuid),thesis_commerce.publish_protected(uuid,jsonb,jsonb),thesis_commerce.read_protected(uuid),thesis_commerce.original_offer_guard() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.can_read_publication(uuid) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.publish_protected(uuid,jsonb,jsonb),thesis_commerce.read_protected(uuid) TO authenticated;
CREATE FUNCTION public.publish_protected_thesis(_id uuid,_data jsonb,_baseline jsonb DEFAULT NULL) RETURNS TABLE(id uuid,slug text,created_at timestamptz) LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.publish_protected(_id,_data,_baseline) $$;
CREATE FUNCTION public.read_protected_thesis(_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.read_protected(_id) $$;
REVOKE ALL ON FUNCTION public.publish_protected_thesis(uuid,jsonb,jsonb),public.read_protected_thesis(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.publish_protected_thesis(uuid,jsonb,jsonb),public.read_protected_thesis(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
