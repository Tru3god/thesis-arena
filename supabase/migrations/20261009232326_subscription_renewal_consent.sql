-- Consent and provider metadata only. Charge execution remains explicitly blocked.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('thesis_commerce.subscription_renewal_agreements') IS NULL THEN RAISE EXCEPTION 'Apply the renewal foundation first'; END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='thesis_commerce' AND table_name='subscription_renewal_agreements' AND column_name='consent_state') THEN RAISE EXCEPTION 'Consent already installed; inspect existing implementation'; END IF;
END $$;
ALTER TABLE thesis_commerce.subscription_renewal_agreements
 ADD COLUMN consent_state text CHECK(consent_state IN ('reserved','policy_recorded','ready','authorized')),
 ADD COLUMN consent_version text CHECK(consent_version='monthly-solana-usdc-v1'),
 ADD COLUMN consented_at timestamptz,
 ADD COLUMN authorized_at timestamptz,
 ADD COLUMN payer_address text CHECK(payer_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 ADD COLUMN creator_address text CHECK(creator_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 ADD COLUMN treasury_address text CHECK(treasury_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 ADD COLUMN billing_owner_id text CHECK(billing_owner_id ~ '^[a-zA-Z0-9_-]{1,200}$'),
 ADD COLUMN policy_owner_id text CHECK(policy_owner_id ~ '^[a-zA-Z0-9_-]{1,200}$'),
 ADD COLUMN provision_token uuid,
 ADD CONSTRAINT renewal_consent_complete CHECK(
  (consent_state IS NULL AND consent_version IS NULL AND consented_at IS NULL AND authorized_at IS NULL AND payer_address IS NULL AND creator_address IS NULL AND treasury_address IS NULL AND billing_owner_id IS NULL AND policy_owner_id IS NULL AND provision_token IS NULL)
  OR (consent_state IS NOT NULL AND consent_version IS NOT NULL AND consented_at IS NOT NULL AND payer_address IS NOT NULL AND creator_address IS NOT NULL AND treasury_address IS NOT NULL AND billing_owner_id IS NOT NULL AND policy_owner_id IS NOT NULL AND provision_token IS NOT NULL AND provider_wallet_id IS NOT NULL
      AND billing_owner_id<>policy_owner_id AND payer_address<>creator_address AND payer_address<>treasury_address AND creator_address<>treasury_address
      AND ((consent_state='reserved' AND provider_policy_id IS NULL AND provider_signer_id IS NULL AND authorized_at IS NULL)
       OR (consent_state='policy_recorded' AND provider_policy_id IS NOT NULL AND provider_signer_id IS NULL AND authorized_at IS NULL)
       OR (consent_state='ready' AND provider_policy_id IS NOT NULL AND provider_signer_id IS NOT NULL AND authorized_at IS NULL)
       OR (consent_state='authorized' AND provider_policy_id IS NOT NULL AND provider_signer_id IS NOT NULL AND authorized_at IS NOT NULL)))
 );
CREATE UNIQUE INDEX renewal_unique_signer ON thesis_commerce.subscription_renewal_agreements(provider_signer_id) WHERE provider_signer_id IS NOT NULL;
CREATE UNIQUE INDEX renewal_unique_policy ON thesis_commerce.subscription_renewal_agreements(provider_policy_id) WHERE provider_policy_id IS NOT NULL;
-- Existing records remain untouched. Provider IDs and consent snapshots are set once.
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
  IF (NEW.id,NEW.subscription_id,NEW.plan_id,NEW.amount_atomic,NEW.asset_id,NEW.platform_fee_bps,NEW.created_at) IS DISTINCT FROM
     (OLD.id,OLD.subscription_id,OLD.plan_id,OLD.amount_atomic,OLD.asset_id,OLD.platform_fee_bps,OLD.created_at) THEN RAISE EXCEPTION 'Renewal terms are immutable'; END IF;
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

-- All backend helpers validate a still-live session and the subscriber's ownership.
CREATE FUNCTION thesis_commerce.renewal_owner(_buyer uuid,_session uuid,_subscription uuid) RETURNS thesis_commerce.creator_subscriptions LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions;
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_buyer,_session);
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session AND user_id=_buyer AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=_subscription AND subscriber_id=_buyer FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 RETURN s;
END $$;
CREATE FUNCTION thesis_commerce.prepare_renewal_consent(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_treasury text,_billing text,_policy_owner text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 UPDATE thesis_commerce.subscription_renewal_agreements SET consent_state='reserved',consent_version='monthly-solana-usdc-v1',consented_at=now(),payer_address=w.address,creator_address=recipient,treasury_address=_treasury,billing_owner_id=_billing,policy_owner_id=_policy_owner,provision_token=_token,provider_wallet_id=w.wallet_id WHERE id=a.id RETURNING * INTO a;
 -- bigint serialized explicitly to prevent JavaScript precision loss.
 RETURN to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text,'provisionNeeded',true);
END $$;
CREATE FUNCTION thesis_commerce.read_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a thesis_commerce.subscription_renewal_agreements;
BEGIN
 PERFORM thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=_subscription;
 RETURN CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text) END;
END $$;
CREATE FUNCTION thesis_commerce.record_renewal_resource(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_kind text,_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a thesis_commerce.subscription_renewal_agreements;
BEGIN
 PERFORM thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=_subscription FOR UPDATE;
 IF NOT FOUND OR a.status<>'disabled' OR a.provision_token IS DISTINCT FROM _token OR _id IS NULL OR _id !~ '^[a-zA-Z0-9_-]{1,200}$' THEN RAISE EXCEPTION 'Invalid provisioning record'; END IF;
 IF _kind='policy' AND a.consent_state='reserved' THEN
  UPDATE thesis_commerce.subscription_renewal_agreements SET provider_policy_id=_id,consent_state='policy_recorded' WHERE id=a.id;
 ELSIF _kind='signer' AND a.consent_state='policy_recorded' AND _id<>a.billing_owner_id AND _id<>a.policy_owner_id THEN
  UPDATE thesis_commerce.subscription_renewal_agreements SET provider_signer_id=_id,consent_state='ready' WHERE id=a.id;
 ELSE RAISE EXCEPTION 'Resource already recorded or out of order'; END IF;
END $$;
CREATE FUNCTION thesis_commerce.confirm_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a thesis_commerce.subscription_renewal_agreements;
BEGIN
 PERFORM thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=_subscription FOR UPDATE;
 IF NOT FOUND OR a.status<>'disabled' OR a.consent_state NOT IN ('ready','authorized') THEN RAISE EXCEPTION 'Restricted provider authorization required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods WHERE subscription_id=_subscription AND period_start<=now() AND period_end>now()) THEN RAISE EXCEPTION 'Active paid subscription required'; END IF;
 IF a.consent_state='ready' THEN UPDATE thesis_commerce.subscription_renewal_agreements SET consent_state='authorized',authorized_at=now() WHERE id=a.id; END IF;
 -- No renewal attempt is created and no payment/access period is granted here.
END $$;
CREATE FUNCTION thesis_commerce.stop_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 UPDATE thesis_commerce.subscription_renewal_agreements SET status=CASE WHEN provider_signer_id IS NULL THEN 'revoked' ELSE 'revocation_pending' END WHERE subscription_id=_subscription AND status='disabled';
END $$;
CREATE FUNCTION thesis_commerce.mark_renewal_revoked(_buyer uuid,_session uuid,_subscription uuid,_signer text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM thesis_commerce.renewal_owner(_buyer,_session,_subscription);
 UPDATE thesis_commerce.subscription_renewal_agreements SET status='revoked' WHERE subscription_id=_subscription AND status='revocation_pending' AND provider_signer_id=_signer;
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=_subscription AND status='revoked' AND provider_signer_id=_signer) THEN RAISE EXCEPTION 'Stopped signer record required'; END IF;
END $$;
CREATE OR REPLACE FUNCTION thesis_commerce.my_renewal_status(_subscription uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; amount bigint;
BEGIN
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=_subscription AND subscriber_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id;
 SELECT amount_atomic INTO amount FROM public.creator_subscription_plans WHERE id=s.plan_id;
 RETURN jsonb_build_object('enabled',false,'status',coalesce(a.status,'disabled'),'consentState',a.consent_state,'amountAtomic',amount::text,'authorizedAt',a.authorized_at);
END $$;
-- Public wrappers are invokers; only service_role can invoke the restricted backend helpers.
CREATE FUNCTION public.prepare_subscription_renewal_consent(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_treasury text,_billing text,_policy_owner text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.prepare_renewal_consent(_buyer,_session,_subscription,_token,_treasury,_billing,_policy_owner) $$;
CREATE FUNCTION public.read_subscription_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.read_renewal_consent(_buyer,_session,_subscription) $$;
CREATE FUNCTION public.record_subscription_renewal_resource(_buyer uuid,_session uuid,_subscription uuid,_token uuid,_kind text,_id text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.record_renewal_resource(_buyer,_session,_subscription,_token,_kind,_id) $$;
CREATE FUNCTION public.confirm_subscription_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.confirm_renewal_consent(_buyer,_session,_subscription) $$;
CREATE FUNCTION public.stop_subscription_renewal_consent(_buyer uuid,_session uuid,_subscription uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.stop_renewal_consent(_buyer,_session,_subscription) $$;
CREATE FUNCTION public.mark_subscription_renewal_revoked(_buyer uuid,_session uuid,_subscription uuid,_signer text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.mark_renewal_revoked(_buyer,_session,_subscription,_signer) $$;
REVOKE ALL ON FUNCTION thesis_commerce.renewal_owner(uuid,uuid,uuid),thesis_commerce.prepare_renewal_consent(uuid,uuid,uuid,uuid,text,text,text),thesis_commerce.read_renewal_consent(uuid,uuid,uuid),thesis_commerce.record_renewal_resource(uuid,uuid,uuid,uuid,text,text),thesis_commerce.confirm_renewal_consent(uuid,uuid,uuid),thesis_commerce.stop_renewal_consent(uuid,uuid,uuid),thesis_commerce.mark_renewal_revoked(uuid,uuid,uuid,text),public.prepare_subscription_renewal_consent(uuid,uuid,uuid,uuid,text,text,text),public.read_subscription_renewal_consent(uuid,uuid,uuid),public.record_subscription_renewal_resource(uuid,uuid,uuid,uuid,text,text),public.confirm_subscription_renewal_consent(uuid,uuid,uuid),public.stop_subscription_renewal_consent(uuid,uuid,uuid),public.mark_subscription_renewal_revoked(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.prepare_renewal_consent(uuid,uuid,uuid,uuid,text,text,text),thesis_commerce.read_renewal_consent(uuid,uuid,uuid),thesis_commerce.record_renewal_resource(uuid,uuid,uuid,uuid,text,text),thesis_commerce.confirm_renewal_consent(uuid,uuid,uuid),thesis_commerce.stop_renewal_consent(uuid,uuid,uuid),thesis_commerce.mark_renewal_revoked(uuid,uuid,uuid,text),public.prepare_subscription_renewal_consent(uuid,uuid,uuid,uuid,text,text,text),public.read_subscription_renewal_consent(uuid,uuid,uuid),public.record_subscription_renewal_resource(uuid,uuid,uuid,uuid,text,text),public.confirm_subscription_renewal_consent(uuid,uuid,uuid),public.stop_subscription_renewal_consent(uuid,uuid,uuid),public.mark_subscription_renewal_revoked(uuid,uuid,uuid,text) TO service_role;
REVOKE ALL ON thesis_commerce.subscription_renewal_agreements,thesis_commerce.subscription_renewal_attempts FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
