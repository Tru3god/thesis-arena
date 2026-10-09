-- Records and cancellation only. No signing, activation RPC or scheduled charges.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.research_payments') IS NULL THEN RAISE EXCEPTION 'Apply direct research checkout first'; END IF;
 IF to_regclass('thesis_commerce.subscription_renewal_agreements') IS NOT NULL THEN RAISE EXCEPTION 'Renewal records already exist; inspect before applying'; END IF;
END $$;

CREATE TABLE thesis_commerce.subscription_renewal_agreements (
 id uuid PRIMARY KEY,
 subscription_id uuid NOT NULL UNIQUE REFERENCES thesis_commerce.creator_subscriptions(id) ON DELETE RESTRICT,
 -- Snapshot of the existing immutable subscription terms, not the latest creator price.
 plan_id uuid NOT NULL REFERENCES public.creator_subscription_plans(id) ON DELETE RESTRICT,
 amount_atomic bigint NOT NULL CHECK(amount_atomic BETWEEN 100000 AND 10000000000 AND amount_atomic%10=0),
 asset_id text NOT NULL DEFAULT 'solana-usdc' CHECK(asset_id='solana-usdc'),
 platform_fee_bps integer NOT NULL DEFAULT 1000 CHECK(platform_fee_bps=1000),
 -- Provider identifiers only. No authorization private keys or access tokens.
 provider_wallet_id text CHECK(length(provider_wallet_id) BETWEEN 1 AND 200),
 provider_signer_id text CHECK(length(provider_signer_id) BETWEEN 1 AND 200),
 provider_policy_id text CHECK(length(provider_policy_id) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'disabled' CHECK(status IN ('disabled','revocation_pending','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(),
 stopped_at timestamptz,
 revoked_at timestamptz,
 CHECK((status='disabled')=(stopped_at IS NULL)),
 CHECK((status='revoked')=(revoked_at IS NOT NULL)),
 CHECK(revoked_at IS NULL OR revoked_at>=stopped_at)
);
CREATE INDEX renewal_revocation_queue ON thesis_commerce.subscription_renewal_agreements(stopped_at,id) WHERE status='revocation_pending';

CREATE TABLE thesis_commerce.subscription_renewal_attempts (
 id uuid PRIMARY KEY,
 agreement_id uuid NOT NULL REFERENCES thesis_commerce.subscription_renewal_agreements(id) ON DELETE RESTRICT,
 period_start timestamptz NOT NULL,
 period_end timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','submitted','uncertain','confirmed','failed','cancelled')),
 -- A submitted or uncertain payment must be reconciled, never blindly retried.
 signature text UNIQUE CHECK(signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,100}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(agreement_id,period_start),
 CHECK(period_end=period_start+interval '1 month'),
 CHECK(status NOT IN ('submitted','confirmed') OR signature IS NOT NULL)
);
CREATE INDEX renewal_attempts_reconciliation ON thesis_commerce.subscription_renewal_attempts(updated_at,id) WHERE status IN ('submitted','uncertain');
ALTER TABLE thesis_commerce.subscription_renewal_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.subscription_renewal_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_commerce.subscription_renewal_agreements,thesis_commerce.subscription_renewal_attempts FROM PUBLIC,anon,authenticated,service_role;
-- Even service_role cannot create/activate agreements or submit charges in this phase.

CREATE FUNCTION thesis_commerce.renewal_agreement_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; p public.creator_subscription_plans;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Renewal history is retained'; END IF;
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=NEW.subscription_id FOR UPDATE;
 SELECT * INTO p FROM public.creator_subscription_plans WHERE id=s.plan_id;
 IF NOT FOUND OR NEW.plan_id<>s.plan_id OR NEW.amount_atomic<>p.amount_atomic THEN RAISE EXCEPTION 'Renewal terms must match the purchased subscription'; END IF;
 IF TG_OP='INSERT' THEN
  IF s.status<>'active' OR NEW.status<>'disabled' OR NEW.provider_wallet_id IS NOT NULL OR NEW.provider_signer_id IS NOT NULL OR NEW.provider_policy_id IS NOT NULL THEN RAISE EXCEPTION 'Renewal starts disabled without provider authorization'; END IF;
  NEW.created_at:=now();
 ELSE
  IF (NEW.id,NEW.subscription_id,NEW.plan_id,NEW.amount_atomic,NEW.asset_id,NEW.platform_fee_bps,NEW.created_at,NEW.provider_wallet_id,NEW.provider_signer_id,NEW.provider_policy_id) IS DISTINCT FROM
     (OLD.id,OLD.subscription_id,OLD.plan_id,OLD.amount_atomic,OLD.asset_id,OLD.platform_fee_bps,OLD.created_at,OLD.provider_wallet_id,OLD.provider_signer_id,OLD.provider_policy_id) THEN RAISE EXCEPTION 'Renewal terms and provider authorization are immutable in this phase'; END IF;
  IF OLD.status='revoked' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Revoked renewal cannot change'; END IF;
  IF OLD.status<>'disabled' AND NEW.status='disabled' THEN RAISE EXCEPTION 'Stopped renewal cannot restart'; END IF;
 END IF;
 IF NEW.status<>'disabled' THEN NEW.stopped_at:=coalesce(OLD.stopped_at,now()); ELSE NEW.stopped_at:=NULL; END IF;
 IF NEW.status='revoked' THEN NEW.revoked_at:=coalesce(OLD.revoked_at,now()); ELSE NEW.revoked_at:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER renewal_agreement_guard BEFORE INSERT OR UPDATE OR DELETE ON thesis_commerce.subscription_renewal_agreements FOR EACH ROW EXECUTE FUNCTION thesis_commerce.renewal_agreement_guard();

CREATE FUNCTION thesis_commerce.renewal_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Renewal history is retained'; END IF;
 IF TG_OP='INSERT' THEN
  -- No automated charging is enabled by installing this foundation.
  RAISE EXCEPTION 'Renewal execution is not enabled yet';
 END IF;
 IF (NEW.id,NEW.agreement_id,NEW.period_start,NEW.period_end,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.agreement_id,OLD.period_start,OLD.period_end,OLD.created_at) THEN RAISE EXCEPTION 'Renewal period is immutable'; END IF;
 IF OLD.status IN ('confirmed','failed','cancelled') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Final renewal history is immutable'; END IF;
 IF OLD.signature IS NOT NULL AND NEW.signature IS DISTINCT FROM OLD.signature THEN RAISE EXCEPTION 'Submitted signature is immutable'; END IF;
 IF NEW.status='cancelled' AND OLD.status<>'reserved' THEN RAISE EXCEPTION 'Submitted or uncertain payments require reconciliation'; END IF;
 NEW.updated_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER renewal_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON thesis_commerce.subscription_renewal_attempts FOR EACH ROW EXECUTE FUNCTION thesis_commerce.renewal_attempt_guard();

-- Hook existing cancellation and failed initial-payment cancellation, including backend calls.
CREATE FUNCTION thesis_commerce.stop_cancelled_subscription_renewal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
  UPDATE thesis_commerce.subscription_renewal_agreements SET status=CASE WHEN provider_signer_id IS NULL THEN 'revoked' ELSE 'revocation_pending' END WHERE subscription_id=NEW.id AND status='disabled';
  UPDATE thesis_commerce.subscription_renewal_attempts r SET status='cancelled'
   FROM thesis_commerce.subscription_renewal_agreements a WHERE r.agreement_id=a.id AND a.subscription_id=NEW.id AND r.status='reserved';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stop_cancelled_subscription_renewal AFTER UPDATE OF status ON thesis_commerce.creator_subscriptions FOR EACH ROW EXECUTE FUNCTION thesis_commerce.stop_cancelled_subscription_renewal();

CREATE FUNCTION thesis_commerce.my_renewal_status(_subscription uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s thesis_commerce.creator_subscriptions; a thesis_commerce.subscription_renewal_agreements;
BEGIN
 SELECT * INTO s FROM thesis_commerce.creator_subscriptions WHERE id=_subscription AND subscriber_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription does not belong to you'; END IF;
 SELECT * INTO a FROM thesis_commerce.subscription_renewal_agreements WHERE subscription_id=s.id;
 RETURN jsonb_build_object('enabled',false,'status',coalesce(a.status,'disabled'));
END $$;
CREATE FUNCTION public.my_subscription_renewal_status(_subscription_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.my_renewal_status(_subscription_id) $$;
REVOKE ALL ON FUNCTION thesis_commerce.renewal_agreement_guard(),thesis_commerce.renewal_attempt_guard(),thesis_commerce.stop_cancelled_subscription_renewal(),thesis_commerce.my_renewal_status(uuid),public.my_subscription_renewal_status(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.my_renewal_status(uuid),public.my_subscription_renewal_status(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
