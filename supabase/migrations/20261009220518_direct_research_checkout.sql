-- Direct noncustodial checkout; historical escrow data is preserved.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.research_payments') IS NOT NULL THEN RAISE EXCEPTION 'Checkout already exists; inspect without overwriting'; END IF;
 IF to_regclass('public.creator_subscription_plans') IS NULL OR to_regprocedure('public.read_protected_thesis(uuid)') IS NULL OR to_regclass('public.user_embedded_wallets') IS NULL THEN RAISE EXCEPTION 'Apply subscription, publishing and embedded wallet foundations first'; END IF;
END $$;
CREATE TABLE public.research_payments (
 id uuid PRIMARY KEY, payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT, session_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('premium','subscription')),
 version_id uuid REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 plan_id uuid REFERENCES public.creator_subscription_plans(id) ON DELETE RESTRICT,
 subscription_id uuid REFERENCES thesis_commerce.creator_subscriptions(id) ON DELETE RESTRICT,
 network text NOT NULL DEFAULT 'solana' CHECK(network='solana'),
 mint text NOT NULL DEFAULT 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' CHECK(mint='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
 payer_address text NOT NULL, creator_address text NOT NULL, treasury_address text NOT NULL,
 gross_atomic bigint NOT NULL CHECK(gross_atomic BETWEEN 100000 AND 10000000000 AND gross_atomic%10=0),
 creator_atomic bigint NOT NULL, platform_atomic bigint NOT NULL,
 quote jsonb NOT NULL CHECK(jsonb_typeof(quote)='object'), message_digest text NOT NULL CHECK(message_digest ~ '^[0-9a-f]{64}$'),
 signature text UNIQUE CHECK(signature IS NULL OR signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 status text NOT NULL DEFAULT 'quoted' CHECK(status IN ('quoted','confirmed','failed')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 verified_at timestamptz, finalized_slot bigint,
 CHECK(payer_id<>creator_id AND payer_address<>creator_address AND payer_address<>treasury_address AND creator_address<>treasury_address),
 CHECK(creator_atomic=gross_atomic*9/10 AND platform_atomic=gross_atomic/10),
 CHECK((kind='premium' AND version_id IS NOT NULL AND plan_id IS NULL AND subscription_id IS NULL) OR (kind='subscription' AND version_id IS NULL AND plan_id IS NOT NULL AND subscription_id IS NOT NULL)),
 CHECK((status='quoted' AND signature IS NULL AND verified_at IS NULL AND finalized_slot IS NULL) OR (status IN ('confirmed','failed') AND signature IS NOT NULL AND verified_at IS NOT NULL AND finalized_slot IS NOT NULL AND finalized_slot>0))
);
CREATE INDEX research_payments_payer ON public.research_payments(payer_id,created_at DESC);
CREATE INDEX research_payments_creator ON public.research_payments(creator_id,created_at DESC);
CREATE INDEX research_payments_version ON public.research_payments(version_id);
CREATE INDEX research_payments_plan ON public.research_payments(plan_id);
CREATE INDEX research_payments_subscription ON public.research_payments(subscription_id);
ALTER TABLE public.research_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_payments FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(id,payer_id,creator_id,kind,version_id,plan_id,subscription_id,network,mint,gross_atomic,creator_atomic,platform_atomic,signature,status,created_at,verified_at) ON public.research_payments TO authenticated;
GRANT SELECT ON public.research_payments TO service_role;
CREATE POLICY research_payment_participants ON public.research_payments FOR SELECT TO authenticated USING(payer_id=(SELECT auth.uid()) OR creator_id=(SELECT auth.uid()));
CREATE FUNCTION thesis_commerce.payment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payment receipts cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-ARRAY['signature','status','verified_at','finalized_slot']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['signature','status','verified_at','finalized_slot']) THEN RAISE EXCEPTION 'Payment terms are immutable'; END IF;
 IF OLD.status<>'quoted' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Final payment is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_immutable BEFORE UPDATE OR DELETE ON public.research_payments FOR EACH ROW EXECUTE FUNCTION thesis_commerce.payment_guard();
-- Backend only: prices/authors/wallets and membership creation are validated again atomically.
CREATE FUNCTION thesis_commerce.prepare_direct_payment(_id uuid,_buyer uuid,_session uuid,_kind text,_target uuid,_quote jsonb,_digest text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old public.research_payments; creator uuid; amount bigint; subscription uuid; qexpiry timestamptz; payer_wallet text; creator_wallet text;
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_buyer,_session);
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session AND user_id=_buyer AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active payer session required'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=_buyer FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Profile required'; END IF;
 SELECT * INTO old FROM public.research_payments WHERE id=_id;
 IF FOUND THEN
  IF old.payer_id<>_buyer OR old.kind<>_kind OR coalesce(old.version_id,old.plan_id)<>_target THEN RAISE EXCEPTION 'Payment request ID already used'; END IF;
  RETURN old.quote;
 END IF;
 IF _kind='premium' THEN
  SELECT v.creator_id,o.amount_atomic::bigint INTO creator,amount FROM public.research_versions v JOIN public.research_offers o ON o.id=v.id AND o.version_id=v.id JOIN public.theses t ON t.protected_version_id=v.id WHERE v.id=_target AND t.access_type='premium' AND NOT t.is_demo AND t.status IN ('published','resolved') AND o.asset_id='solana-usdc' AND o.platform_fee_bps=1000;
  IF creator IS NULL THEN RAISE EXCEPTION 'Premium original offer required'; END IF;
  IF EXISTS(SELECT 1 FROM public.research_entitlements WHERE buyer_id=_buyer AND version_id=_target) THEN RAISE EXCEPTION 'Original version already owned'; END IF;
 ELSE
  IF _kind<>'subscription' THEN RAISE EXCEPTION 'Unsupported payment type'; END IF;
  SELECT creator_id,amount_atomic INTO creator,amount FROM public.creator_subscription_plans WHERE id=_target;
  IF creator IS NULL OR _target IS DISTINCT FROM (SELECT id FROM public.creator_subscription_plans WHERE creator_id=creator ORDER BY created_at DESC,id DESC LIMIT 1) THEN RAISE EXCEPTION 'Subscription price changed; review again'; END IF;
  IF EXISTS(SELECT 1 FROM thesis_commerce.creator_subscriptions WHERE creator_id=creator AND subscriber_id=_buyer AND status<>'cancelled') THEN RAISE EXCEPTION 'Existing membership or pending payment; manage it before subscribing again'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.approved_assets WHERE id='solana-usdc' AND enabled AND network='solana' AND decimals=6 AND token_address='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v') THEN RAISE EXCEPTION 'Payment asset is unavailable'; END IF;
 IF creator=_buyer THEN RAISE EXCEPTION 'Cannot purchase your own research or subscription'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_payments WHERE payer_id=_buyer AND kind=_kind AND coalesce(version_id,plan_id)=_target AND status='quoted' AND expires_at>now()) THEN RAISE EXCEPTION 'Payment already awaiting confirmation'; END IF;
 IF (SELECT count(*) FROM public.research_payments WHERE payer_id=_buyer AND created_at>now()-interval '1 minute')>=5 THEN RAISE EXCEPTION 'Wait before preparing more payments'; END IF;
 SELECT address INTO payer_wallet FROM public.user_embedded_wallets WHERE user_id=_buyer AND chain_type='solana' AND status='ready';
 SELECT address INTO creator_wallet FROM public.user_embedded_wallets WHERE user_id=creator AND chain_type='solana' AND status='ready';
 IF payer_wallet IS NULL OR creator_wallet IS NULL THEN RAISE EXCEPTION 'Embedded wallets required'; END IF;
 IF (_quote->>'id',_quote->>'kind',_quote->>'targetId',_quote->>'creatorId',_quote->>'gross',_quote->>'creator',_quote->>'platform',_quote->>'creatorAddress') IS DISTINCT FROM (_id::text,_kind,_target::text,creator::text,amount::text,(amount*9/10)::text,(amount/10)::text,creator_wallet)
 OR _quote->'transfer'->>'address' IS DISTINCT FROM payer_wallet OR _quote->'transfer'->>'atomic' IS DISTINCT FROM amount::text OR _quote->'transfer'->>'network' IS DISTINCT FROM 'solana' THEN RAISE EXCEPTION 'Payment terms changed; review again'; END IF;
 qexpiry:=to_timestamp((_quote->'transfer'->>'expires')::numeric/1000);
 IF qexpiry<=clock_timestamp() OR qexpiry>clock_timestamp()+interval '2 minutes' THEN RAISE EXCEPTION 'Payment estimate expired'; END IF;
 IF _kind='subscription' THEN
  subscription:=_id;
  INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES(subscription,creator,_buyer,_target);
 END IF;
 INSERT INTO public.research_payments(id,payer_id,creator_id,session_id,kind,version_id,plan_id,subscription_id,payer_address,creator_address,treasury_address,gross_atomic,creator_atomic,platform_atomic,quote,message_digest,expires_at)
 VALUES(_id,_buyer,creator,_session,_kind,CASE WHEN _kind='premium' THEN _target END,CASE WHEN _kind='subscription' THEN _target END,subscription,payer_wallet,creator_wallet,_quote->>'treasuryAddress',amount,amount*9/10,amount/10,_quote,_digest,qexpiry);
 RETURN _quote;
END $$;
-- Only trusted server code may call this AFTER finalized native-USDC message/signature verification.
CREATE FUNCTION thesis_commerce.settle_direct_payment(_id uuid,_buyer uuid,_session uuid,_signature text,_digest text,_status text,_slot bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.research_payments; s thesis_commerce.creator_subscriptions; ts timestamptz:=now();
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_buyer,_session);
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session AND user_id=_buyer AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active payer session required'; END IF;
 SELECT * INTO p FROM public.research_payments WHERE id=_id AND payer_id=_buyer FOR UPDATE;
 IF NOT FOUND OR p.message_digest IS DISTINCT FROM _digest THEN RAISE EXCEPTION 'Payment proof differs from quote'; END IF;
 IF p.status<>'quoted' THEN
  IF p.signature IS DISTINCT FROM _signature OR p.status IS DISTINCT FROM _status THEN RAISE EXCEPTION 'Different proof already recorded'; END IF;
  RETURN jsonb_build_object('status',p.status,'subscriptionId',p.subscription_id);
 END IF;
 IF _status NOT IN ('confirmed','failed') OR _status IS NULL OR _slot IS NULL OR _slot<1 THEN RAISE EXCEPTION 'Finalized proof required'; END IF;
 IF EXISTS(SELECT 1 FROM public.thesis_tips WHERE signature=_signature) THEN RAISE EXCEPTION 'Signature already used by another payment'; END IF;
 IF p.subscription_id IS NOT NULL THEN SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=p.subscription_id FOR UPDATE; END IF;
 UPDATE public.research_payments SET signature=_signature,status=_status,verified_at=ts,finalized_slot=_slot WHERE id=p.id;
 IF _status='confirmed' AND p.kind='premium' THEN
  INSERT INTO public.research_entitlements(buyer_id,version_id,source,backend_reference) VALUES(p.payer_id,p.version_id,'backend','direct-solana:'||p.id::text) ON CONFLICT(buyer_id,version_id) DO NOTHING;
 ELSIF p.kind='subscription' AND s.status<>'cancelled' THEN
  IF _status='confirmed' THEN
   INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference) VALUES(p.id,s.id,ts,ts+interval '1 month','direct-solana:'||p.id::text);
   UPDATE thesis_commerce.creator_subscriptions SET status='active' WHERE id=s.id;
  ELSE UPDATE thesis_commerce.creator_subscriptions SET status='cancelled' WHERE id=s.id; END IF;
 END IF;
 RETURN jsonb_build_object('status',_status,'subscriptionId',p.subscription_id);
END $$;
-- A viewer can read only their own membership state, never the creator's private member records.
CREATE FUNCTION thesis_commerce.my_membership(_creator uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in'; END IF;
 SELECT jsonb_build_object('id',s.id,'status',s.status,'active',s.status='active' AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods p WHERE p.subscription_id=s.id AND p.period_start<=now() AND p.period_end>now()),'paidUntil',(SELECT max(p.period_end) FROM thesis_commerce.subscription_periods p WHERE p.subscription_id=s.id)) INTO result FROM thesis_commerce.creator_subscriptions s WHERE s.creator_id=_creator AND s.subscriber_id=auth.uid() ORDER BY s.created_at DESC,s.id DESC LIMIT 1;
 RETURN result;
END $$;
CREATE FUNCTION public.prepare_direct_research_payment(_id uuid,_buyer uuid,_session uuid,_kind text,_target uuid,_quote jsonb,_digest text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.prepare_direct_payment(_id,_buyer,_session,_kind,_target,_quote,_digest) $$;
CREATE FUNCTION public.settle_direct_research_payment(_id uuid,_buyer uuid,_session uuid,_signature text,_digest text,_status text,_slot bigint) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.settle_direct_payment(_id,_buyer,_session,_signature,_digest,_status,_slot) $$;
CREATE FUNCTION public.my_creator_membership(_creator uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.my_membership(_creator) $$;
REVOKE ALL ON FUNCTION thesis_commerce.payment_guard(),thesis_commerce.prepare_direct_payment(uuid,uuid,uuid,text,uuid,jsonb,text),thesis_commerce.settle_direct_payment(uuid,uuid,uuid,text,text,text,bigint),thesis_commerce.my_membership(uuid),public.prepare_direct_research_payment(uuid,uuid,uuid,text,uuid,jsonb,text),public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint),public.my_creator_membership(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.prepare_direct_payment(uuid,uuid,uuid,text,uuid,jsonb,text),thesis_commerce.settle_direct_payment(uuid,uuid,uuid,text,text,text,bigint),public.prepare_direct_research_payment(uuid,uuid,uuid,text,uuid,jsonb,text),public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.my_membership(uuid),public.my_creator_membership(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
