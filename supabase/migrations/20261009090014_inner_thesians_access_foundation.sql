-- Access foundation only: no checkout, recurring signer, scheduler or charges.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('thesis_commerce.version_content') IS NULL THEN RAISE EXCEPTION 'Apply monetization foundation first'; END IF;
 IF to_regclass('public.creator_subscription_plans') IS NOT NULL OR to_regclass('thesis_commerce.creator_subscriptions') IS NOT NULL OR to_regclass('public.research_access_types') IS NOT NULL THEN
 RAISE EXCEPTION 'Subscription objects already exist; inspect before applying'; END IF;
END $$;
CREATE TABLE public.creator_subscription_plans (
 id uuid PRIMARY KEY, creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 amount_atomic bigint NOT NULL CHECK(amount_atomic BETWEEN 100000 AND 10000000000 AND amount_atomic%10=0),
 asset_id text NOT NULL DEFAULT 'solana-usdc' REFERENCES thesis_commerce.approved_assets(id) ON DELETE RESTRICT CHECK(asset_id='solana-usdc'),
 platform_fee_bps integer NOT NULL DEFAULT 1000 CHECK(platform_fee_bps=1000),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,creator_id)
);
CREATE INDEX subscription_plans_creator ON public.creator_subscription_plans(creator_id,created_at DESC,id DESC);
CREATE TABLE thesis_commerce.creator_subscriptions (
 id uuid PRIMARY KEY, creator_id uuid NOT NULL, subscriber_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 plan_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz,
 FOREIGN KEY(plan_id,creator_id) REFERENCES public.creator_subscription_plans(id,creator_id) ON DELETE RESTRICT,
 CHECK(creator_id<>subscriber_id), CHECK((status='cancelled')=(cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX subscription_one_current ON thesis_commerce.creator_subscriptions(creator_id,subscriber_id) WHERE status<>'cancelled';
CREATE INDEX subscriptions_subscriber ON thesis_commerce.creator_subscriptions(subscriber_id,created_at DESC);
CREATE INDEX subscriptions_plan ON thesis_commerce.creator_subscriptions(plan_id);
CREATE TABLE thesis_commerce.subscription_periods (
 id uuid PRIMARY KEY, subscription_id uuid NOT NULL REFERENCES thesis_commerce.creator_subscriptions(id) ON DELETE RESTRICT,
 period_start timestamptz NOT NULL, period_end timestamptz NOT NULL,
 backend_reference text NOT NULL UNIQUE CHECK(length(trim(backend_reference)) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(subscription_id,period_start),
 CHECK(period_end=period_start+interval '1 month')
);
CREATE INDEX subscription_periods_access ON thesis_commerce.subscription_periods(subscription_id,period_end);
CREATE TABLE public.research_access_types (
 version_id uuid PRIMARY KEY REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 access_type text NOT NULL CHECK(access_type IN ('free','premium','super')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.creator_subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_access_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.creator_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.subscription_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creator_subscription_plans,public.research_access_types,thesis_commerce.creator_subscriptions,thesis_commerce.subscription_periods FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.creator_subscription_plans,public.research_access_types TO anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON thesis_commerce.creator_subscriptions TO service_role;
GRANT SELECT,INSERT ON thesis_commerce.subscription_periods TO service_role;
CREATE POLICY subscription_prices_public ON public.creator_subscription_plans FOR SELECT TO anon,authenticated USING(true);
CREATE POLICY research_types_public ON public.research_access_types FOR SELECT TO anon,authenticated USING(EXISTS(SELECT 1 FROM public.research_versions v WHERE v.id=version_id));
CREATE TRIGGER subscription_plans_immutable BEFORE UPDATE OR DELETE ON public.creator_subscription_plans FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER subscription_periods_immutable BEFORE UPDATE OR DELETE ON thesis_commerce.subscription_periods FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER research_types_immutable BEFORE UPDATE OR DELETE ON public.research_access_types FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE FUNCTION thesis_commerce.subscription_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Subscription history is retained'; END IF;
 IF TG_OP='INSERT' THEN
  NEW.created_at:=now(); IF NEW.status<>'pending' THEN RAISE EXCEPTION 'New subscriptions start pending'; END IF;
 ELSE
  IF (NEW.id,NEW.creator_id,NEW.subscriber_id,NEW.plan_id,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.creator_id,OLD.subscriber_id,OLD.plan_id,OLD.created_at) THEN RAISE EXCEPTION 'Subscription terms are immutable'; END IF;
  IF OLD.status='cancelled' THEN RAISE EXCEPTION 'Cancelled subscriptions cannot be reactivated'; END IF;
  IF NEW.status='pending' AND OLD.status='active' THEN RAISE EXCEPTION 'Cannot reset active subscription'; END IF;
 END IF;
 IF NEW.status='cancelled' THEN NEW.cancelled_at:=now(); ELSE NEW.cancelled_at:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER subscription_terms_guard BEFORE INSERT OR UPDATE OR DELETE ON thesis_commerce.creator_subscriptions FOR EACH ROW EXECUTE FUNCTION thesis_commerce.subscription_guard();
CREATE FUNCTION thesis_commerce.subscription_period_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions;
BEGIN
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=NEW.subscription_id FOR UPDATE;
 IF NOT FOUND OR s.status='cancelled' THEN RAISE EXCEPTION 'Subscription is unavailable or cancelled'; END IF;
 IF EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods p WHERE p.subscription_id=s.id AND p.period_start<NEW.period_end AND p.period_end>NEW.period_start) THEN RAISE EXCEPTION 'Subscription periods cannot overlap'; END IF;
 NEW.created_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER subscription_period_guard BEFORE INSERT ON thesis_commerce.subscription_periods FOR EACH ROW EXECUTE FUNCTION thesis_commerce.subscription_period_guard();
CREATE FUNCTION thesis_commerce.is_inner_thesian(_creator uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM thesis_commerce.creator_subscriptions s JOIN thesis_commerce.subscription_periods p ON p.subscription_id=s.id
 WHERE s.creator_id=_creator AND s.subscriber_id=auth.uid() AND s.status='active' AND p.period_start<=now() AND p.period_end>now())
$$;
CREATE FUNCTION thesis_commerce.set_subscription_price(_id uuid,_amount text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.creator_subscription_plans;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to set your subscription price'; END IF;
 IF _amount IS NULL OR _amount !~ '^[1-9][0-9]{0,10}$' THEN RAISE EXCEPTION 'Use integer USDC atomic units'; END IF;
 SELECT * INTO existing FROM public.creator_subscription_plans WHERE id=_id;
 IF FOUND THEN
  IF existing.creator_id=auth.uid() AND existing.amount_atomic=_amount::bigint THEN RETURN _id; END IF;
  RAISE EXCEPTION 'Price request ID already used';
 END IF;
 INSERT INTO public.creator_subscription_plans(id,creator_id,amount_atomic) VALUES(_id,auth.uid(),_amount::bigint);
 RETURN _id;
END $$;
CREATE FUNCTION thesis_commerce.cancel_subscription(_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to cancel'; END IF;
 PERFORM 1 FROM thesis_commerce.creator_subscriptions WHERE id=_id AND subscriber_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 UPDATE thesis_commerce.creator_subscriptions SET status='cancelled' WHERE id=_id AND status<>'cancelled';
 RETURN true;
END $$;
CREATE FUNCTION thesis_commerce.inner_count(_creator uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*) FROM thesis_commerce.creator_subscriptions s WHERE s.creator_id=_creator AND s.status='active'
 AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods p WHERE p.subscription_id=s.id AND p.period_start<=now() AND p.period_end>now())
$$;
CREATE FUNCTION thesis_commerce.inner_list(_creator uuid,_offset integer) RETURNS TABLE(id uuid,username text,display_name text,avatar_url text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT thesis_commerce.is_inner_thesian(_creator) THEN RAISE EXCEPTION 'Only active Inner Thesians can view this list'; END IF;
 IF _offset IS NULL OR _offset<0 OR _offset>100000 THEN RAISE EXCEPTION 'Invalid page offset'; END IF;
 RETURN QUERY SELECT pr.id,pr.username,pr.display_name,pr.avatar_url FROM thesis_commerce.creator_subscriptions s JOIN public.profiles pr ON pr.id=s.subscriber_id
 WHERE s.creator_id=_creator AND s.status='active' AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods p WHERE p.subscription_id=s.id AND p.period_start<=now() AND p.period_end>now())
 ORDER BY s.created_at DESC,s.id DESC LIMIT 20 OFFSET _offset;
END $$;
-- Existing editions keep their premium purchase behavior; no old data is rewritten.
CREATE OR REPLACE FUNCTION thesis_commerce.can_read_version(_version_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.research_versions v JOIN public.theses t ON t.id=v.thesis_id
 LEFT JOIN public.research_access_types a ON a.version_id=v.id
 WHERE v.id=_version_id AND NOT t.is_demo AND t.status IN ('published','resolved') AND
 (a.access_type='free' OR (auth.uid() IS NOT NULL AND (v.creator_id=auth.uid() OR thesis_commerce.is_inner_thesian(v.creator_id)
 OR (coalesce(a.access_type,'premium')='premium' AND EXISTS(SELECT 1 FROM public.research_entitlements e WHERE e.version_id=v.id AND e.buyer_id=auth.uid()))))))
$$;
CREATE FUNCTION thesis_commerce.create_classified_version(_id uuid,_thesis_id uuid,_summary text,_content text,_images text[],_access text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing text;
BEGIN
 IF _access IS NULL OR _access NOT IN ('free','premium','super') THEN RAISE EXCEPTION 'Invalid research access type'; END IF;
 -- An old edition cannot be relabelled or used to override existing purchase terms.
 IF EXISTS(SELECT 1 FROM public.research_versions WHERE id=_id) THEN
  SELECT coalesce(a.access_type,'premium') INTO existing FROM public.research_versions v LEFT JOIN public.research_access_types a ON a.version_id=v.id WHERE v.id=_id;
  IF existing<>_access THEN RAISE EXCEPTION 'Published access type is immutable'; END IF;
  RETURN thesis_commerce.create_version(_id,_thesis_id,_summary,_content,_images);
 END IF;
 PERFORM thesis_commerce.create_version(_id,_thesis_id,_summary,_content,_images);
 INSERT INTO public.research_access_types(version_id,access_type) VALUES(_id,_access);
 RETURN _id;
END $$;
CREATE FUNCTION thesis_commerce.research_purchase_type_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.research_access_types a WHERE a.version_id=NEW.version_id AND a.access_type<>'premium') THEN RAISE EXCEPTION 'Only Premium Thesis editions permit purchase access'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER research_offer_type_guard BEFORE INSERT ON public.research_offers FOR EACH ROW EXECUTE FUNCTION thesis_commerce.research_purchase_type_guard();
CREATE TRIGGER research_entitlement_type_guard BEFORE INSERT ON public.research_entitlements FOR EACH ROW EXECUTE FUNCTION thesis_commerce.research_purchase_type_guard();
CREATE OR REPLACE FUNCTION thesis_commerce.can_read_image(_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM thesis_commerce.version_content c WHERE c.image_paths @> ARRAY[_name] AND thesis_commerce.can_read_version(c.version_id))
$$;
CREATE POLICY free_research_images_read ON storage.objects FOR SELECT TO anon USING(bucket_id='research-premium-images' AND thesis_commerce.can_read_image(name));
-- Private helpers have no ambient PUBLIC execute privileges.
REVOKE ALL ON FUNCTION thesis_commerce.subscription_guard(),thesis_commerce.subscription_period_guard(),thesis_commerce.is_inner_thesian(uuid),
 thesis_commerce.set_subscription_price(uuid,text),thesis_commerce.cancel_subscription(uuid),thesis_commerce.inner_count(uuid),thesis_commerce.inner_list(uuid,integer),
 thesis_commerce.create_classified_version(uuid,uuid,text,text,text[],text),thesis_commerce.research_purchase_type_guard() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.set_subscription_price(uuid,text),thesis_commerce.cancel_subscription(uuid),thesis_commerce.inner_list(uuid,integer),thesis_commerce.create_classified_version(uuid,uuid,text,text,text[],text) TO authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.inner_count(uuid),thesis_commerce.read_version(uuid) TO anon,authenticated;
CREATE FUNCTION public.set_creator_subscription_price(_id uuid,_amount_atomic text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.set_subscription_price(_id,_amount_atomic) $$;
CREATE FUNCTION public.cancel_creator_subscription(_id uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.cancel_subscription(_id) $$;
CREATE FUNCTION public.inner_thesians_count(_creator_id uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.inner_count(_creator_id) $$;
CREATE FUNCTION public.inner_thesians_list(_creator_id uuid,_offset integer DEFAULT 0) RETURNS TABLE(id uuid,username text,display_name text,avatar_url text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.inner_list(_creator_id,_offset) $$;
CREATE FUNCTION public.create_classified_research_version(_id uuid,_thesis_id uuid,_summary text,_content text,_images text[],_access_type text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.create_classified_version(_id,_thesis_id,_summary,_content,_images,_access_type) $$;
REVOKE ALL ON FUNCTION public.set_creator_subscription_price(uuid,text),public.cancel_creator_subscription(uuid),public.inner_thesians_count(uuid),public.inner_thesians_list(uuid,integer),public.create_classified_research_version(uuid,uuid,text,text,text[],text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_creator_subscription_price(uuid,text),public.cancel_creator_subscription(uuid),public.inner_thesians_list(uuid,integer),public.create_classified_research_version(uuid,uuid,text,text,text[],text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inner_thesians_count(uuid),public.read_research_version(uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
