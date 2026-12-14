-- Versioned USDC fee rollout. No data rewrite, scheduler enablement or on-chain deployment.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION thesis_commerce.commerce_fee(_gross numeric,_policy text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
BEGIN
 IF _gross<1 OR _gross<>trunc(_gross) OR _gross>9007199254740991 THEN RAISE EXCEPTION 'Invalid USDC amount'; END IF;
 IF _policy='legacy-10pct' THEN RETURN trunc(_gross/10); END IF;
 IF _policy='usdc-1pct-cap-0.10-v1' THEN RETURN least(trunc(_gross/100),100000); END IF;
 RAISE EXCEPTION 'Unknown fee policy';
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.commerce_fee(numeric,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.commerce_fee(numeric,text) TO service_role;

-- Adding the historical default preserves existing quotes and immutable receipts.
ALTER TABLE public.thesis_tips ADD COLUMN fee_policy text NOT NULL DEFAULT 'legacy-10pct';
ALTER TABLE public.research_payments ADD COLUMN fee_policy text NOT NULL DEFAULT 'legacy-10pct';
ALTER TABLE thesis_commerce.subscription_renewal_agreements ADD COLUMN fee_policy text NOT NULL DEFAULT 'legacy-10pct';
ALTER TABLE thesis_commerce.subscription_renewal_agreements ALTER COLUMN fee_policy SET DEFAULT 'usdc-1pct-cap-0.10-v1';
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint WHERE contype='c'
 AND conrelid IN ('public.thesis_tips'::regclass,'public.research_payments'::regclass)
 AND pg_get_constraintdef(oid) LIKE '%creator_atomic%' AND pg_get_constraintdef(oid) LIKE '%platform_atomic%'
 LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',r.tbl,r.conname); END LOOP;
END $$;
ALTER TABLE public.thesis_tips ADD CONSTRAINT tips_versioned_split CHECK (
 fee_policy IN ('legacy-10pct','usdc-1pct-cap-0.10-v1') AND
 platform_atomic=thesis_commerce.commerce_fee(gross_atomic,fee_policy) AND creator_atomic=gross_atomic-platform_atomic
 AND coalesce(quote->>'feePolicy','legacy-10pct')=fee_policy);
ALTER TABLE public.research_payments ADD CONSTRAINT payments_versioned_split CHECK (
 fee_policy IN ('legacy-10pct','usdc-1pct-cap-0.10-v1') AND
 platform_atomic=thesis_commerce.commerce_fee(gross_atomic,fee_policy) AND creator_atomic=gross_atomic-platform_atomic
 AND coalesce(quote->>'feePolicy','legacy-10pct')=fee_policy);
ALTER TABLE public.research_offers DROP CONSTRAINT research_offers_platform_fee_bps_check;
ALTER TABLE public.research_offers ADD CONSTRAINT research_offers_platform_fee_bps_check CHECK(platform_fee_bps IN (100,1000));
ALTER TABLE public.research_offers ALTER COLUMN platform_fee_bps SET DEFAULT 100;
ALTER TABLE public.creator_subscription_plans DROP CONSTRAINT creator_subscription_plans_platform_fee_bps_check;
ALTER TABLE public.creator_subscription_plans ADD CONSTRAINT creator_subscription_plans_platform_fee_bps_check CHECK(platform_fee_bps IN (100,1000));
ALTER TABLE public.creator_subscription_plans ALTER COLUMN platform_fee_bps SET DEFAULT 100;
ALTER TABLE thesis_commerce.purchase_intents DROP CONSTRAINT purchase_intents_platform_fee_bps_check;
ALTER TABLE thesis_commerce.purchase_intents ADD CONSTRAINT purchase_intents_platform_fee_bps_check CHECK(platform_fee_bps IN (100,1000));
ALTER TABLE thesis_commerce.subscription_renewal_agreements DROP CONSTRAINT subscription_renewal_agreements_platform_fee_bps_check;
ALTER TABLE thesis_commerce.subscription_renewal_agreements ADD CONSTRAINT renewal_fee_policy CHECK(
 (fee_policy='legacy-10pct' AND platform_fee_bps=1000) OR
 (fee_policy='usdc-1pct-cap-0.10-v1' AND platform_fee_bps=100));
ALTER TABLE thesis_commerce.subscription_renewal_agreements ALTER COLUMN platform_fee_bps SET DEFAULT 100;
CREATE FUNCTION thesis_commerce.guard_renewal_fee_policy() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF (NEW.fee_policy,NEW.platform_fee_bps) IS DISTINCT FROM (OLD.fee_policy,OLD.platform_fee_bps) AND NOT (OLD.consent_state IS NULL AND NEW.consent_state='reserved' AND NEW.fee_policy='usdc-1pct-cap-0.10-v1' AND NEW.platform_fee_bps=100) THEN RAISE EXCEPTION 'Saved fee policy is immutable; new consent required'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.guard_renewal_fee_policy() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER renewal_fee_immutable BEFORE UPDATE ON thesis_commerce.subscription_renewal_agreements FOR EACH ROW EXECUTE FUNCTION thesis_commerce.guard_renewal_fee_policy();

CREATE OR REPLACE FUNCTION thesis_commerce.prepare_direct_payment(_id uuid,_buyer uuid,_session uuid,_kind text,_target uuid,_quote jsonb,_digest text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old public.research_payments; creator uuid; amount bigint; subscription uuid; qexpiry timestamptz; payer_wallet text; creator_wallet text; fee numeric; policy text:=coalesce(_quote->>'feePolicy','legacy-10pct');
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
  SELECT v.creator_id,o.amount_atomic::bigint INTO creator,amount FROM public.research_versions v JOIN public.research_offers o ON o.id=v.id AND o.version_id=v.id JOIN public.theses t ON t.protected_version_id=v.id WHERE v.id=_target AND t.access_type='premium' AND NOT t.is_demo AND t.status IN ('published','resolved') AND o.asset_id='solana-usdc' AND o.platform_fee_bps IN (100,1000);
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
 fee:=thesis_commerce.commerce_fee(amount,policy);
 IF (_quote->>'id',_quote->>'kind',_quote->>'targetId',_quote->>'creatorId',_quote->>'gross',_quote->>'creator',_quote->>'platform',_quote->>'creatorAddress') IS DISTINCT FROM (_id::text,_kind,_target::text,creator::text,amount::text,(amount-fee)::text,fee::text,creator_wallet)
 OR _quote->'transfer'->>'address' IS DISTINCT FROM payer_wallet OR _quote->'transfer'->>'atomic' IS DISTINCT FROM amount::text OR _quote->'transfer'->>'network' IS DISTINCT FROM 'solana' THEN RAISE EXCEPTION 'Payment terms changed; review again'; END IF;
 qexpiry:=to_timestamp((_quote->'transfer'->>'expires')::numeric/1000);
 IF qexpiry<=clock_timestamp() OR qexpiry>clock_timestamp()+interval '2 minutes' THEN RAISE EXCEPTION 'Payment estimate expired'; END IF;
 IF _kind='subscription' THEN
  subscription:=_id;
  INSERT INTO thesis_commerce.creator_subscriptions(id,creator_id,subscriber_id,plan_id) VALUES(subscription,creator,_buyer,_target);
 END IF;
 INSERT INTO public.research_payments(id,payer_id,creator_id,session_id,kind,version_id,plan_id,subscription_id,payer_address,creator_address,treasury_address,gross_atomic,creator_atomic,platform_atomic,quote,message_digest,expires_at,fee_policy)
 VALUES(_id,_buyer,creator,_session,_kind,CASE WHEN _kind='premium' THEN _target END,CASE WHEN _kind='subscription' THEN _target END,subscription,payer_wallet,creator_wallet,_quote->>'treasuryAddress',amount,amount-fee,fee,_quote,_digest,qexpiry,policy);
 RETURN _quote;
END $$;

ALTER TABLE thesis_commerce.escrow_receipts ADD COLUMN fee_policy text NOT NULL DEFAULT 'legacy-10pct';
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='thesis_commerce.escrow_receipts'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%platform_atomic%' AND pg_get_constraintdef(oid) LIKE '%gross_atomic%'
 AND pg_get_constraintdef(oid) NOT LIKE '%creator_atomic%'
 LOOP EXECUTE format('ALTER TABLE thesis_commerce.escrow_receipts DROP CONSTRAINT %I',r.conname); END LOOP;
END $$;
ALTER TABLE thesis_commerce.escrow_receipts ADD CONSTRAINT escrow_receipt_versioned_fee CHECK(
 fee_policy IN ('legacy-10pct','usdc-1pct-cap-0.10-v1') AND platform_atomic=thesis_commerce.commerce_fee(gross_atomic,fee_policy));
CREATE OR REPLACE FUNCTION thesis_commerce.settle_escrow_receipt(
 _deployment_id uuid,_offer_id uuid,_buyer_id uuid,_payer_wallet text,_transaction_id text,_event_index integer,
 _gross_atomic text,_escrow_reference text,_block_reference text,_order_digest text,_proof_digest text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE deployment thesis_commerce.escrow_deployments; offer public.research_offers; existing thesis_commerce.escrow_receipts; receipt_id uuid; fee numeric;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend settlement only'; END IF;
 IF _gross_atomic IS NULL OR _gross_atomic !~ '^[1-9][0-9]{0,15}$' THEN RAISE EXCEPTION 'Use positive integer atomic units'; END IF;
 SELECT * INTO deployment FROM thesis_commerce.escrow_deployments WHERE id=_deployment_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Escrow deployment is not registered'; END IF;
 SELECT * INTO offer FROM public.research_offers WHERE id=_offer_id;
 IF NOT FOUND OR offer.asset_id<>deployment.asset_id OR offer.amount_atomic<>_gross_atomic::numeric OR offer.platform_fee_bps NOT IN (100,1000) THEN
 RAISE EXCEPTION 'Receipt must match the exact offer asset, edition and amount'; END IF;
 -- Serialize by buyer: concurrent workers cannot create two purchases for the same edition.
 PERFORM 1 FROM public.profiles WHERE id=_buyer_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Buyer profile is missing'; END IF;
 SELECT * INTO existing FROM thesis_commerce.escrow_receipts WHERE chain_reference=deployment.chain_reference AND transaction_id=_transaction_id AND event_index=_event_index;
 IF FOUND THEN
 IF (existing.deployment_id,existing.offer_id,existing.buyer_id,existing.payer_wallet,existing.gross_atomic,existing.escrow_reference,existing.block_reference,existing.order_digest,existing.proof_digest)
 IS NOT DISTINCT FROM (_deployment_id,_offer_id,_buyer_id,_payer_wallet,_gross_atomic::numeric,_escrow_reference,_block_reference,_order_digest,_proof_digest) THEN RETURN existing.id; END IF;
 RAISE EXCEPTION 'Chain receipt already consumed with different fields'; END IF;
 -- Reconciliation retries for an already recorded receipt work even after disabling ingestion.
 IF NOT deployment.ingestion_enabled THEN RAISE EXCEPTION 'Escrow ingestion is disabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.approved_assets a WHERE a.id=offer.asset_id AND a.network=deployment.network AND a.enabled) THEN RAISE EXCEPTION 'Escrow asset is unavailable'; END IF;
 IF offer.creator_id=_buyer_id THEN RAISE EXCEPTION 'Creators already have access to their editions'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_entitlements e WHERE e.buyer_id=_buyer_id AND e.version_id=offer.version_id) THEN
 RAISE EXCEPTION 'Buyer already has this edition; reconcile any extra deposit before crediting'; END IF;
 fee:=thesis_commerce.commerce_fee(offer.amount_atomic,CASE WHEN offer.platform_fee_bps=100 THEN 'usdc-1pct-cap-0.10-v1' ELSE 'legacy-10pct' END);
 INSERT INTO thesis_commerce.escrow_receipts(deployment_id,chain_reference,offer_id,version_id,buyer_id,creator_id,asset_id,payer_wallet,transaction_id,event_index,escrow_reference,block_reference,order_digest,proof_digest,gross_atomic,platform_atomic,creator_atomic,fee_policy)
 VALUES(deployment.id,deployment.chain_reference,offer.id,offer.version_id,_buyer_id,offer.creator_id,offer.asset_id,_payer_wallet,_transaction_id,_event_index,_escrow_reference,_block_reference,_order_digest,_proof_digest,offer.amount_atomic,fee,offer.amount_atomic-fee,CASE WHEN offer.platform_fee_bps=100 THEN 'usdc-1pct-cap-0.10-v1' ELSE 'legacy-10pct' END) RETURNING id INTO receipt_id;
 INSERT INTO thesis_commerce.escrow_journal VALUES(receipt_id,'escrow_asset',offer.amount_atomic),(receipt_id,'creator_payable',-(offer.amount_atomic-fee)),(receipt_id,'platform_revenue',-fee);
 INSERT INTO public.research_entitlements(buyer_id,version_id,source,backend_reference) VALUES(_buyer_id,offer.version_id,'backend','escrow:'||receipt_id::text);
 RETURN receipt_id;
END $$;

CREATE OR REPLACE FUNCTION thesis_commerce.my_renewal_status(_subscription uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; amount bigint; due timestamptz;
BEGIN
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=_subscription AND subscriber_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id;
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE agreement_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1;
 SELECT amount_atomic INTO amount FROM public.creator_subscription_plans WHERE id=s.plan_id;
 SELECT max(period_end) INTO due FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id;
 RETURN jsonb_build_object('feePolicy',CASE WHEN a.consent_state IS NULL THEN 'usdc-1pct-cap-0.10-v1' ELSE a.fee_policy END,'enabled',coalesce(a.fee_policy='usdc-1pct-cap-0.10-v1' AND a.status='disabled' AND a.consent_state='authorized' AND s.status='active' AND (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton),false),'status',coalesce(a.status,'disabled'),'consentState',a.consent_state,'amountAtomic',amount::text,'authorizedAt',a.authorized_at,'nextDue',due,'lastPayment',r.status);
END $$;

CREATE OR REPLACE FUNCTION thesis_commerce.claim_renewal(_token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; due timestamptz;
BEGIN
 IF _token IS NULL OR NOT (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton) THEN RETURN NULL; END IF;
 FOR s IN SELECT cs.* FROM thesis_commerce.creator_subscriptions cs
  WHERE cs.status='active' AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_renewal_agreements ag WHERE ag.subscription_id=cs.id AND ag.status='disabled' AND ag.consent_state='authorized' AND ag.fee_policy='usdc-1pct-cap-0.10-v1')
  ORDER BY cs.id FOR UPDATE SKIP LOCKED
 LOOP
  SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id FOR UPDATE;
  SELECT max(period_end) INTO due FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id;
  -- No early charge or backlog charging. A missed renewal older than 24h needs a new subscription.
  IF due IS NULL OR due>now() OR due<now()-interval '24 hours' THEN CONTINUE; END IF;
  IF EXISTS(SELECT 1 FROM thesis_commerce.subscription_renewal_attempts WHERE agreement_id=a.id AND status IN ('submitted','uncertain')) THEN CONTINUE; END IF;
  SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE agreement_id=a.id AND period_start=due FOR UPDATE;
  IF FOUND THEN
   IF r.status<>'reserved' OR r.lease_token IS NULL OR r.lease_until>now() THEN CONTINUE; END IF;
   UPDATE thesis_commerce.subscription_renewal_attempts SET lease_token=_token,lease_until=now()+interval '5 minutes' WHERE id=r.id RETURNING * INTO r;
  ELSE
   INSERT INTO thesis_commerce.subscription_renewal_attempts(id,agreement_id,period_start,period_end,lease_token,lease_until)
    VALUES(gen_random_uuid(),a.id,due,due+interval '1 month',_token,now()+interval '5 minutes') RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('attempt',to_jsonb(r),'agreement',to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text),'subscriber_id',s.subscriber_id);
 END LOOP;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION thesis_commerce.arm_renewal(_id uuid,_token uuid,_transaction text,_digest text,_slot bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; due timestamptz;
BEGIN
 SELECT cs.* INTO s FROM thesis_commerce.creator_subscriptions cs JOIN thesis_commerce.subscription_renewal_agreements ag ON ag.subscription_id=cs.id JOIN thesis_commerce.subscription_renewal_attempts at ON at.agreement_id=ag.id WHERE at.id=_id FOR UPDATE OF cs;
 SELECT ag.* INTO a FROM thesis_commerce.subscription_renewal_agreements ag JOIN thesis_commerce.subscription_renewal_attempts at ON at.agreement_id=ag.id WHERE at.id=_id FOR UPDATE OF ag;
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR _token IS NULL OR r.lease_token IS NULL OR r.lease_until IS NULL OR r.status<>'reserved' OR r.lease_token IS DISTINCT FROM _token OR r.lease_until<=now() OR s.status<>'active' OR a.status<>'disabled' OR a.consent_state<>'authorized' OR a.fee_policy<>'usdc-1pct-cap-0.10-v1' OR NOT (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton) THEN RETURN false; END IF;
 SELECT max(period_end) INTO due FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id;
 IF due IS DISTINCT FROM r.period_start OR due>now() OR due<now()-interval '24 hours' THEN RETURN false; END IF;
 IF _transaction IS NULL OR _digest IS NULL OR _slot IS NULL THEN RAISE EXCEPTION 'Submission identity required'; END IF;
 -- Commit uncertainty BEFORE calling provider. No subsequent job is allowed to send again.
 UPDATE thesis_commerce.subscription_renewal_attempts SET status='uncertain',unsigned_transaction=_transaction,message_digest=_digest,prepared_slot=_slot,submission_started_at=now(),last_error='submission_uncertain' WHERE id=r.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION thesis_commerce.renewal_agreement_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; p public.creator_subscription_plans;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Renewal history is retained'; END IF;
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=NEW.subscription_id FOR UPDATE;
 SELECT * INTO p FROM public.creator_subscription_plans WHERE id=s.plan_id;
 IF NOT FOUND OR NEW.plan_id<>s.plan_id OR NEW.amount_atomic<>p.amount_atomic THEN RAISE EXCEPTION 'Renewal terms must match the purchased subscription'; END IF;
 IF TG_OP='INSERT' THEN
  IF s.status<>'active' OR NEW.status<>'disabled' OR NEW.provider_signer_id IS NOT NULL OR NEW.provider_policy_id IS NOT NULL OR (NEW.consent_state IS NOT NULL AND NEW.consent_state<>'reserved') OR (NEW.consent_state IS NULL AND NEW.provider_wallet_id IS NOT NULL) THEN RAISE EXCEPTION 'Renewal starts disabled without provider authorization'; END IF;
  NEW.created_at:=now();
 ELSE
  IF (NEW.id,NEW.subscription_id,NEW.plan_id,NEW.amount_atomic,NEW.asset_id,NEW.created_at) IS DISTINCT FROM
     (OLD.id,OLD.subscription_id,OLD.plan_id,OLD.amount_atomic,OLD.asset_id,OLD.created_at) THEN RAISE EXCEPTION 'Renewal terms are immutable'; END IF;
  IF NEW.consent_state IS NULL AND (NEW.provider_wallet_id,NEW.provider_signer_id,NEW.provider_policy_id) IS DISTINCT FROM (OLD.provider_wallet_id,OLD.provider_signer_id,OLD.provider_policy_id) THEN RAISE EXCEPTION 'Provider authorization requires consent'; END IF;
  IF OLD.status='revoked' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Revoked renewal cannot change'; END IF;
  IF OLD.status<>'disabled' AND NEW.status='disabled' THEN RAISE EXCEPTION 'Stopped renewal cannot restart'; END IF;
  IF OLD.consent_state IS NOT NULL AND (NEW.consent_version,NEW.consented_at,NEW.payer_address,NEW.creator_address,NEW.treasury_address,NEW.billing_owner_id,NEW.policy_owner_id,NEW.provision_token,NEW.provider_wallet_id) IS DISTINCT FROM (OLD.consent_version,OLD.consented_at,OLD.payer_address,OLD.creator_address,OLD.treasury_address,OLD.billing_owner_id,OLD.policy_owner_id,OLD.provision_token,OLD.provider_wallet_id) THEN RAISE EXCEPTION 'Agreed wallet permissions are immutable'; END IF;
  IF (OLD.provider_signer_id IS NOT NULL AND NEW.provider_signer_id IS DISTINCT FROM OLD.provider_signer_id) OR (OLD.provider_policy_id IS NOT NULL AND NEW.provider_policy_id IS DISTINCT FROM OLD.provider_policy_id) OR (OLD.authorized_at IS NOT NULL AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at) THEN RAISE EXCEPTION 'Provider authorization history is immutable'; END IF;
  IF NEW.consent_state IS DISTINCT FROM OLD.consent_state AND NOT (
   (OLD.consent_state IS NULL AND NEW.consent_state='reserved') OR
   (OLD.consent_state='reserved' AND NEW.consent_state='policy_recorded') OR
   (OLD.consent_state='policy_recorded' AND NEW.consent_state='ready') OR
   (OLD.consent_state='ready' AND NEW.consent_state='authorized')
  ) THEN RAISE EXCEPTION 'Invalid consent transition'; END IF;
 END IF;
 IF NEW.consent_state IS NOT NULL AND (TG_OP='INSERT' OR NEW.consent_state IS DISTINCT FROM OLD.consent_state) THEN
  IF s.status<>'active' OR NEW.status<>'disabled' THEN RAISE EXCEPTION 'Active unstopped subscription required'; END IF;
 END IF;
 IF NEW.status<>'disabled' THEN NEW.stopped_at:=coalesce(OLD.stopped_at,now()); ELSE NEW.stopped_at:=NULL; END IF;
 IF NEW.status='revoked' THEN NEW.revoked_at:=coalesce(OLD.revoked_at,now()); ELSE NEW.revoked_at:=NULL; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION thesis_commerce.prepare_renewal_consent(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_treasury text,_billing text,_policy_owner text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; p public.creator_subscription_plans; w public.user_embedded_wallets; recipient text;
BEGIN
 s:=thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 IF s.status<>'active' OR NOT EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id AND period_start<=now() AND period_end>now()) THEN RAISE EXCEPTION 'Active paid subscription required'; END IF;
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id FOR UPDATE;
 IF FOUND AND a.status<>'disabled' THEN RAISE EXCEPTION 'Stopped renewal cannot restart'; END IF;
 IF a.consent_state IS NOT NULL THEN RETURN to_jsonb(a)||jsonb_build_object('provisionNeeded',false); END IF;
 IF _token IS NULL OR _billing IS NULL OR _policy_owner IS NULL OR _billing=_policy_owner THEN RAISE EXCEPTION 'Separate provider owners required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.research_payments WHERE subscription_id=s.id AND payer_id=_buyer AND status='confirmed') THEN RAISE EXCEPTION 'Verified original payment required'; END IF;
 SELECT * INTO p FROM public.creator_subscription_plans WHERE id=s.plan_id;
 SELECT * INTO w FROM public.user_embedded_wallets WHERE user_id=_buyer AND chain_type='solana' AND status='ready';
 SELECT address INTO recipient FROM public.user_embedded_wallets WHERE user_id=s.creator_id AND chain_type='solana' AND status='ready';
 IF w.wallet_id IS NULL OR recipient IS NULL THEN RAISE EXCEPTION 'Verified embedded wallets required'; END IF;
 IF a.id IS NULL THEN
  INSERT INTO thesis_commerce.subscription_renewal_agreements(id,subscription_id,plan_id,amount_atomic) VALUES(gen_random_uuid(),s.id,p.id,p.amount_atomic) RETURNING * INTO a;
 END IF;
 UPDATE thesis_commerce.subscription_renewal_agreements SET fee_policy='usdc-1pct-cap-0.10-v1',platform_fee_bps=100,consent_state='reserved',consent_version='monthly-solana-usdc-v1',consented_at=now(),payer_address=w.address,creator_address=recipient,treasury_address=_treasury,billing_owner_id=_billing,policy_owner_id=_policy_owner,provision_token=_token,provider_wallet_id=w.wallet_id WHERE id=a.id RETURNING * INTO a;
 -- bigint serialized explicitly to prevent JavaScript precision loss.
 RETURN to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text,'provisionNeeded',true);
END $$;

-- Pause new scheduled charges across the schema/app cutover. Pending proofs still reconcile.
UPDATE thesis_commerce.renewal_worker_control SET enabled=false WHERE singleton;
-- Old app versions must not provision a legacy provider policy for a new capped agreement.
CREATE OR REPLACE FUNCTION public.prepare_subscription_renewal_consent(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_treasury text,_billing text,_policy_owner text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Fee policy upgraded; refresh THESIS before authorising renewals'; END $$;
CREATE FUNCTION public.prepare_subscription_renewal_consent_v2(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_treasury text,_billing text,_policy_owner text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT thesis_commerce.prepare_renewal_consent(_buyer,_session,_subscription,_token,_treasury,_billing,_policy_owner)
$$;
REVOKE ALL ON FUNCTION public.prepare_subscription_renewal_consent_v2(uuid,uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_subscription_renewal_consent_v2(uuid,uuid,uuid,uuid,text,text,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
