-- Additive execution ledger. Installation leaves charging disabled.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('public.confirm_subscription_renewal_consent(uuid,uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'Apply renewal consent first'; END IF;
 IF to_regclass('thesis_commerce.renewal_worker_control') IS NOT NULL THEN RAISE EXCEPTION 'Worker already installed; inspect instead of overwriting'; END IF;
END $$;
CREATE TABLE thesis_commerce.renewal_worker_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO thesis_commerce.renewal_worker_control(singleton) VALUES(true);
ALTER TABLE thesis_commerce.renewal_worker_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_commerce.renewal_worker_control FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE thesis_commerce.subscription_renewal_agreements ADD COLUMN revocation_checked_at timestamptz;
ALTER TABLE thesis_commerce.subscription_renewal_attempts
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN unsigned_transaction text CHECK(length(unsigned_transaction) BETWEEN 1 AND 4096),
 ADD COLUMN message_digest text CHECK(message_digest ~ '^[0-9a-f]{64}$'),
 ADD COLUMN prepared_slot bigint CHECK(prepared_slot>0),
 ADD COLUMN submission_started_at timestamptz,
 ADD COLUMN verified_slot bigint CHECK(verified_slot>0),
 ADD COLUMN last_error text CHECK(last_error IN ('preflight_unavailable','submission_uncertain','verification_unavailable'));
CREATE INDEX renewal_attempts_worker_reserved ON thesis_commerce.subscription_renewal_attempts(lease_until,id) WHERE status='reserved' AND lease_token IS NOT NULL;
-- Existing historical attempts retain their old values. New claims must have a lease.
CREATE OR REPLACE FUNCTION thesis_commerce.renewal_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Renewal history is retained'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'reserved' OR NEW.lease_token IS NULL OR NEW.lease_until IS NULL OR NEW.signature IS NOT NULL OR NEW.submission_started_at IS NOT NULL THEN RAISE EXCEPTION 'Leased reservation required'; END IF;
  NEW.created_at:=now();
 ELSE
  IF (NEW.id,NEW.agreement_id,NEW.period_start,NEW.period_end,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.agreement_id,OLD.period_start,OLD.period_end,OLD.created_at) THEN RAISE EXCEPTION 'Renewal period is immutable'; END IF;
  IF OLD.status IN ('confirmed','failed','cancelled') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Final renewal history is immutable'; END IF;
  IF OLD.signature IS NOT NULL AND NEW.signature IS DISTINCT FROM OLD.signature THEN RAISE EXCEPTION 'Submitted signature is immutable'; END IF;
  IF OLD.submission_started_at IS NOT NULL AND (NEW.lease_token,NEW.unsigned_transaction,NEW.message_digest,NEW.prepared_slot,NEW.submission_started_at) IS DISTINCT FROM (OLD.lease_token,OLD.unsigned_transaction,OLD.message_digest,OLD.prepared_slot,OLD.submission_started_at) THEN RAISE EXCEPTION 'Submission identity is immutable'; END IF;
  IF NEW.status<>OLD.status AND NOT (
    (OLD.status='reserved' AND NEW.status IN ('uncertain','cancelled')) OR
    (OLD.status='uncertain' AND NEW.status IN ('submitted','confirmed','failed')) OR
    (OLD.status='submitted' AND NEW.status IN ('confirmed','failed'))
  ) THEN RAISE EXCEPTION 'Invalid renewal transition'; END IF;
  IF NEW.status='uncertain' AND (NEW.message_digest IS NULL OR NEW.unsigned_transaction IS NULL OR NEW.prepared_slot IS NULL OR NEW.submission_started_at IS NULL) THEN RAISE EXCEPTION 'Durable submission identity required'; END IF;
  IF NEW.status IN ('confirmed','failed') AND (NEW.signature IS NULL OR NEW.verified_slot IS NULL) THEN RAISE EXCEPTION 'Finalized chain proof required'; END IF;
 END IF;
 NEW.updated_at:=now(); RETURN NEW;
END $$;
-- Parent subscription is always locked before agreement/attempt, matching cancellation.
CREATE FUNCTION thesis_commerce.claim_renewal(_token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; due timestamptz;
BEGIN
 IF _token IS NULL OR NOT (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton) THEN RETURN NULL; END IF;
 FOR s IN SELECT cs.* FROM thesis_commerce.creator_subscriptions cs
  WHERE cs.status='active' AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_renewal_agreements ag WHERE ag.subscription_id=cs.id AND ag.status='disabled' AND ag.consent_state='authorized')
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
CREATE FUNCTION thesis_commerce.arm_renewal(_id uuid,_token uuid,_transaction text,_digest text,_slot bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; due timestamptz;
BEGIN
 SELECT cs.* INTO s FROM thesis_commerce.creator_subscriptions cs JOIN thesis_commerce.subscription_renewal_agreements ag ON ag.subscription_id=cs.id JOIN thesis_commerce.subscription_renewal_attempts at ON at.agreement_id=ag.id WHERE at.id=_id FOR UPDATE OF cs;
 SELECT ag.* INTO a FROM thesis_commerce.subscription_renewal_agreements ag JOIN thesis_commerce.subscription_renewal_attempts at ON at.agreement_id=ag.id WHERE at.id=_id FOR UPDATE OF ag;
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR _token IS NULL OR r.lease_token IS NULL OR r.lease_until IS NULL OR r.status<>'reserved' OR r.lease_token IS DISTINCT FROM _token OR r.lease_until<=now() OR s.status<>'active' OR a.status<>'disabled' OR a.consent_state<>'authorized' OR NOT (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton) THEN RETURN false; END IF;
 SELECT max(period_end) INTO due FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id;
 IF due IS DISTINCT FROM r.period_start OR due>now() OR due<now()-interval '24 hours' THEN RETURN false; END IF;
 IF _transaction IS NULL OR _digest IS NULL OR _slot IS NULL THEN RAISE EXCEPTION 'Submission identity required'; END IF;
 -- Commit uncertainty BEFORE calling provider. No subsequent job is allowed to send again.
 UPDATE thesis_commerce.subscription_renewal_attempts SET status='uncertain',unsigned_transaction=_transaction,message_digest=_digest,prepared_slot=_slot,submission_started_at=now(),last_error='submission_uncertain' WHERE id=r.id;
 RETURN true;
END $$;
CREATE FUNCTION thesis_commerce.defer_renewal(_id uuid,_token uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE thesis_commerce.subscription_renewal_attempts SET lease_until=now()+interval '1 hour',last_error='preflight_unavailable' WHERE id=_id AND lease_token=_token AND status='reserved';
END $$;
CREATE FUNCTION thesis_commerce.record_renewal_signature(_id uuid,_signature text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r thesis_commerce.subscription_renewal_attempts;
BEGIN
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.submission_started_at IS NULL OR _signature IS NULL THEN RAISE EXCEPTION 'Submitted attempt required'; END IF;
 IF r.signature IS NOT NULL THEN IF r.signature<>_signature THEN RAISE EXCEPTION 'Different signature'; END IF; RETURN; END IF;
 IF r.status<>'uncertain' THEN RAISE EXCEPTION 'Uncertain attempt required'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_payments WHERE signature=_signature) OR EXISTS(SELECT 1 FROM public.thesis_tips WHERE signature=_signature) THEN RAISE EXCEPTION 'Signature already used'; END IF;
 UPDATE thesis_commerce.subscription_renewal_attempts SET signature=_signature,status='submitted',last_error=NULL WHERE id=r.id;
END $$;
CREATE FUNCTION thesis_commerce.settle_renewal(_id uuid,_signature text,_digest text,_result text,_slot bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; r thesis_commerce.subscription_renewal_attempts;
BEGIN
 SELECT cs.* INTO s FROM thesis_commerce.creator_subscriptions cs JOIN thesis_commerce.subscription_renewal_agreements ag ON ag.subscription_id=cs.id JOIN thesis_commerce.subscription_renewal_attempts at ON at.agreement_id=ag.id WHERE at.id=_id FOR UPDATE OF cs;
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.submission_started_at IS NULL OR r.message_digest IS NULL OR r.unsigned_transaction IS NULL OR r.prepared_slot IS NULL OR _digest IS NULL OR _signature IS NULL OR r.signature IS DISTINCT FROM _signature OR r.message_digest IS DISTINCT FROM _digest OR _result IS NULL OR _result NOT IN ('confirmed','failed') OR _slot IS NULL OR _slot<r.prepared_slot THEN RAISE EXCEPTION 'Finalized matching chain proof required'; END IF;
 IF r.status IN ('confirmed','failed') THEN
  IF r.status<>_result OR r.verified_slot<>_slot THEN RAISE EXCEPTION 'Different final proof'; END IF; RETURN;
 END IF;
 IF r.status<>'submitted' THEN RAISE EXCEPTION 'Recorded signature required'; END IF;
 UPDATE thesis_commerce.subscription_renewal_attempts SET status=_result,verified_slot=_slot,last_error=NULL WHERE id=r.id;
 -- Cancellation is final. Reconcile already-broadcast funds but never restore access.
 IF _result='confirmed' AND s.status<>'cancelled' THEN
  INSERT INTO thesis_commerce.subscription_periods(id,subscription_id,period_start,period_end,backend_reference)
   VALUES(r.id,s.id,r.period_start,r.period_end,'renewal-solana:'||r.id::text);
 END IF;
END $$;
CREATE FUNCTION thesis_commerce.renewal_work() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('enabled',(SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton),
 'pending',coalesce((SELECT jsonb_agg(item) FROM (SELECT jsonb_build_object('attempt',to_jsonb(r),'agreement',to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text),'subscriber_id',s.subscriber_id) item FROM thesis_commerce.subscription_renewal_attempts r JOIN thesis_commerce.subscription_renewal_agreements a ON a.id=r.agreement_id JOIN thesis_commerce.creator_subscriptions s ON s.id=a.subscription_id WHERE r.status IN ('submitted','uncertain') AND r.submission_started_at IS NOT NULL AND r.lease_until<=now() ORDER BY r.updated_at LIMIT 2) t),'[]'::jsonb),
 'revocations',coalesce((SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('amount_atomic',a.amount_atomic::text)) FROM (SELECT * FROM thesis_commerce.subscription_renewal_agreements WHERE status='revocation_pending' AND provider_signer_id IS NOT NULL AND (revocation_checked_at IS NULL OR revocation_checked_at<=now()-interval '5 minutes') ORDER BY revocation_checked_at NULLS FIRST,stopped_at LIMIT 2) a),'[]'::jsonb))
$$;
CREATE FUNCTION thesis_commerce.worker_mark_revoked(_id uuid,_signer text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM thesis_commerce.creator_subscriptions s JOIN thesis_commerce.subscription_renewal_agreements a ON a.subscription_id=s.id WHERE a.id=_id FOR UPDATE OF s;
 UPDATE thesis_commerce.subscription_renewal_agreements SET status='revoked' WHERE id=_id AND status='revocation_pending' AND provider_signer_id=_signer;
END $$;
CREATE FUNCTION thesis_commerce.touch_renewal_check(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE thesis_commerce.subscription_renewal_attempts SET lease_until=now()+interval '5 minutes' WHERE id=_id AND status IN ('submitted','uncertain') AND submission_started_at IS NOT NULL;
END $$;
CREATE FUNCTION thesis_commerce.touch_renewal_revocation(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM thesis_commerce.creator_subscriptions s JOIN thesis_commerce.subscription_renewal_agreements a ON a.subscription_id=s.id WHERE a.id=_id FOR UPDATE OF s;
 UPDATE thesis_commerce.subscription_renewal_agreements SET revocation_checked_at=now() WHERE id=_id AND status='revocation_pending';
END $$;
CREATE FUNCTION public.touch_subscription_renewal_revocation(_id uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.touch_renewal_revocation(_id) $$;
CREATE FUNCTION public.touch_subscription_renewal_check(_id uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.touch_renewal_check(_id) $$;
CREATE FUNCTION public.claim_subscription_renewal(_token uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.claim_renewal(_token) $$;
CREATE FUNCTION public.arm_subscription_renewal(_id uuid,_token uuid,_transaction text,_digest text,_slot bigint) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.arm_renewal(_id,_token,_transaction,_digest,_slot) $$;
CREATE FUNCTION public.defer_subscription_renewal(_id uuid,_token uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.defer_renewal(_id,_token) $$;
CREATE FUNCTION public.record_subscription_renewal_signature(_id uuid,_signature text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.record_renewal_signature(_id,_signature) $$;
CREATE FUNCTION public.settle_subscription_renewal(_id uuid,_signature text,_digest text,_result text,_slot bigint) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.settle_renewal(_id,_signature,_digest,_result,_slot) $$;
CREATE FUNCTION public.subscription_renewal_work() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.renewal_work() $$;
CREATE FUNCTION public.worker_mark_subscription_renewal_revoked(_id uuid,_signer text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.worker_mark_revoked(_id,_signer) $$;
CREATE OR REPLACE FUNCTION thesis_commerce.my_renewal_status(_subscription uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements; r thesis_commerce.subscription_renewal_attempts; amount bigint; due timestamptz;
BEGIN
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=_subscription AND subscriber_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id;
 SELECT * INTO r FROM thesis_commerce.subscription_renewal_attempts WHERE agreement_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1;
 SELECT amount_atomic INTO amount FROM public.creator_subscription_plans WHERE id=s.plan_id;
 SELECT max(period_end) INTO due FROM thesis_commerce.subscription_periods WHERE subscription_id=s.id;
 RETURN jsonb_build_object('enabled',coalesce(a.status='disabled' AND a.consent_state='authorized' AND s.status='active' AND (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton),false),'status',coalesce(a.status,'disabled'),'consentState',a.consent_state,'amountAtomic',amount::text,'authorizedAt',a.authorized_at,'nextDue',due,'lastPayment',r.status);
END $$;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('claim_renewal','arm_renewal','defer_renewal','record_renewal_signature','settle_renewal','renewal_work','worker_mark_revoked','claim_subscription_renewal','arm_subscription_renewal','defer_subscription_renewal','record_subscription_renewal_signature','settle_subscription_renewal','subscription_renewal_work','worker_mark_subscription_renewal_revoked','touch_renewal_check','touch_subscription_renewal_check','touch_renewal_revocation','touch_subscription_renewal_revocation') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.sig);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.sig);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
