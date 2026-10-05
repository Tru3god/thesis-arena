-- Step 2B.1: disabled escrow accounting foundation. No deployed contracts or money movement.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.research_entitlements') IS NULL OR to_regclass('thesis_commerce.approved_assets') IS NULL THEN
 RAISE EXCEPTION 'Apply edition/access foundation first'; END IF;
 IF to_regclass('thesis_commerce.escrow_deployments') IS NOT NULL OR to_regclass('thesis_commerce.escrow_receipts') IS NOT NULL
 OR to_regclass('thesis_commerce.escrow_journal') IS NOT NULL THEN RAISE EXCEPTION 'Escrow objects exist; inspect without overwriting'; END IF;
END $$;
CREATE TABLE thesis_commerce.escrow_deployments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 network text NOT NULL CHECK(network IN ('solana','base')),
 chain_reference text NOT NULL CHECK(length(trim(chain_reference)) BETWEEN 1 AND 100),
 program_address text NOT NULL CHECK(length(trim(program_address)) BETWEEN 1 AND 100),
 asset_id text NOT NULL REFERENCES thesis_commerce.approved_assets(id) ON DELETE RESTRICT,
 source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 audit_reference text,
 ingestion_enabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(NOT ingestion_enabled OR length(trim(coalesce(audit_reference,''))) BETWEEN 1 AND 1000),
 UNIQUE(chain_reference,program_address,asset_id)
);
CREATE INDEX escrow_deployments_asset ON thesis_commerce.escrow_deployments(asset_id);
CREATE TABLE thesis_commerce.escrow_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 deployment_id uuid NOT NULL REFERENCES thesis_commerce.escrow_deployments(id) ON DELETE RESTRICT,
 chain_reference text NOT NULL,
 offer_id uuid NOT NULL REFERENCES public.research_offers(id) ON DELETE RESTRICT,
 version_id uuid NOT NULL REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 asset_id text NOT NULL REFERENCES thesis_commerce.approved_assets(id) ON DELETE RESTRICT,
 payer_wallet text NOT NULL CHECK(length(trim(payer_wallet)) BETWEEN 1 AND 100),
 transaction_id text NOT NULL CHECK(length(trim(transaction_id)) BETWEEN 1 AND 200),
 event_index integer NOT NULL CHECK(event_index>=0),
 escrow_reference text NOT NULL CHECK(length(trim(escrow_reference)) BETWEEN 1 AND 200),
 block_reference text NOT NULL CHECK(length(trim(block_reference)) BETWEEN 1 AND 200),
 order_digest text NOT NULL CHECK(order_digest ~ '^[a-f0-9]{64}$'),
 proof_digest text NOT NULL CHECK(proof_digest ~ '^[a-f0-9]{64}$'),
 gross_atomic numeric(16,0) NOT NULL CHECK(gross_atomic BETWEEN 1 AND 9007199254740991),
 platform_atomic numeric(16,0) NOT NULL CHECK(platform_atomic=trunc(gross_atomic/10)),
 creator_atomic numeric(16,0) NOT NULL CHECK(creator_atomic=gross_atomic-platform_atomic),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chain_reference,transaction_id,event_index),
 UNIQUE(deployment_id,escrow_reference), UNIQUE(buyer_id,version_id)
);
CREATE INDEX escrow_receipts_offer ON thesis_commerce.escrow_receipts(offer_id);
CREATE INDEX escrow_receipts_version ON thesis_commerce.escrow_receipts(version_id);
CREATE INDEX escrow_receipts_buyer ON thesis_commerce.escrow_receipts(buyer_id,created_at DESC);
CREATE INDEX escrow_receipts_creator ON thesis_commerce.escrow_receipts(creator_id,created_at DESC);
CREATE INDEX escrow_receipts_asset ON thesis_commerce.escrow_receipts(asset_id);
CREATE TABLE thesis_commerce.escrow_journal (
 receipt_id uuid NOT NULL REFERENCES thesis_commerce.escrow_receipts(id) ON DELETE RESTRICT,
 account text NOT NULL CHECK(account IN ('escrow_asset','creator_payable','platform_revenue')),
 amount_atomic numeric(16,0) NOT NULL,
 PRIMARY KEY(receipt_id,account)
);
ALTER TABLE thesis_commerce.escrow_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.escrow_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_commerce.escrow_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_commerce.escrow_deployments,thesis_commerce.escrow_receipts,thesis_commerce.escrow_journal FROM PUBLIC,anon,authenticated,service_role;
-- Replace unrestricted backend provisioning with the single atomic settlement path.
-- Previously issued lifetime grants remain intact; creator update grants still work.
REVOKE INSERT ON public.research_entitlements FROM service_role;
CREATE TRIGGER escrow_receipts_immutable BEFORE UPDATE OR DELETE ON thesis_commerce.escrow_receipts FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE TRIGGER escrow_journal_immutable BEFORE UPDATE OR DELETE ON thesis_commerce.escrow_journal FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record();
CREATE FUNCTION thesis_commerce.deployment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.id,NEW.network,NEW.chain_reference,NEW.program_address,NEW.asset_id,NEW.source_digest,NEW.created_at)
 IS DISTINCT FROM (OLD.id,OLD.network,OLD.chain_reference,OLD.program_address,OLD.asset_id,OLD.source_digest,OLD.created_at) THEN
 RAISE EXCEPTION 'Escrow deployment identity is immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER escrow_deployment_identity BEFORE UPDATE OR DELETE ON thesis_commerce.escrow_deployments FOR EACH ROW EXECUTE FUNCTION thesis_commerce.deployment_guard();
CREATE FUNCTION thesis_commerce.journal_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt thesis_commerce.escrow_receipts;
BEGIN
 SELECT * INTO receipt FROM thesis_commerce.escrow_receipts WHERE id=NEW.receipt_id;
 IF (SELECT count(*) FROM thesis_commerce.escrow_journal WHERE receipt_id=receipt.id)<>3
 OR EXISTS(SELECT 1 FROM thesis_commerce.escrow_journal j WHERE j.receipt_id=receipt.id AND j.amount_atomic IS DISTINCT FROM
 CASE j.account WHEN 'escrow_asset' THEN receipt.gross_atomic WHEN 'creator_payable' THEN -receipt.creator_atomic ELSE -receipt.platform_atomic END)
 THEN RAISE EXCEPTION 'Escrow journal must balance to the exact receipt allocation'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER escrow_journal_balanced AFTER INSERT ON thesis_commerce.escrow_journal DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION thesis_commerce.journal_guard();
CREATE FUNCTION thesis_commerce.receipt_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF (SELECT count(*) FROM thesis_commerce.escrow_journal j WHERE j.receipt_id=NEW.id)<>3 OR
 NOT EXISTS(SELECT 1 FROM public.research_entitlements e WHERE e.buyer_id=NEW.buyer_id AND e.version_id=NEW.version_id
 AND e.source='backend' AND e.backend_reference='escrow:'||NEW.id::text) THEN
 RAISE EXCEPTION 'Every escrow receipt requires a balanced journal and exact edition access'; END IF; RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER escrow_receipt_complete AFTER INSERT ON thesis_commerce.escrow_receipts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION thesis_commerce.receipt_guard();
CREATE FUNCTION thesis_commerce.settle_escrow_receipt(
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
 IF NOT FOUND OR offer.asset_id<>deployment.asset_id OR offer.amount_atomic<>_gross_atomic::numeric OR offer.platform_fee_bps<>1000 THEN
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
 fee:=trunc(offer.amount_atomic/10);
 INSERT INTO thesis_commerce.escrow_receipts(deployment_id,chain_reference,offer_id,version_id,buyer_id,creator_id,asset_id,payer_wallet,transaction_id,event_index,escrow_reference,block_reference,order_digest,proof_digest,gross_atomic,platform_atomic,creator_atomic)
 VALUES(deployment.id,deployment.chain_reference,offer.id,offer.version_id,_buyer_id,offer.creator_id,offer.asset_id,_payer_wallet,_transaction_id,_event_index,_escrow_reference,_block_reference,_order_digest,_proof_digest,offer.amount_atomic,fee,offer.amount_atomic-fee) RETURNING id INTO receipt_id;
 INSERT INTO thesis_commerce.escrow_journal VALUES(receipt_id,'escrow_asset',offer.amount_atomic),(receipt_id,'creator_payable',-(offer.amount_atomic-fee)),(receipt_id,'platform_revenue',-fee);
 INSERT INTO public.research_entitlements(buyer_id,version_id,source,backend_reference) VALUES(_buyer_id,offer.version_id,'backend','escrow:'||receipt_id::text);
 RETURN receipt_id;
END $$;
CREATE FUNCTION public.settle_research_escrow_receipt(
 _deployment_id uuid,_offer_id uuid,_buyer_id uuid,_payer_wallet text,_transaction_id text,_event_index integer,
 _gross_atomic text,_escrow_reference text,_block_reference text,_order_digest text,_proof_digest text
) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT thesis_commerce.settle_escrow_receipt(_deployment_id,_offer_id,_buyer_id,_payer_wallet,_transaction_id,_event_index,_gross_atomic,_escrow_reference,_block_reference,_order_digest,_proof_digest)
$$;
REVOKE ALL ON FUNCTION thesis_commerce.deployment_guard(),thesis_commerce.journal_guard(),thesis_commerce.receipt_guard(),
 thesis_commerce.settle_escrow_receipt(uuid,uuid,uuid,text,text,integer,text,text,text,text,text),
 public.settle_research_escrow_receipt(uuid,uuid,uuid,text,text,integer,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.settle_escrow_receipt(uuid,uuid,uuid,text,text,integer,text,text,text,text,text),
 public.settle_research_escrow_receipt(uuid,uuid,uuid,text,text,integer,text,text,text,text,text) TO service_role;
-- Private buyer receipts: prices are text, preserving exact atomic units.
CREATE FUNCTION thesis_commerce.my_escrow_purchases() RETURNS TABLE(receipt_id uuid,version_id uuid,asset_id text,gross_atomic text,transaction_id text,created_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT r.id,r.version_id,r.asset_id,r.gross_atomic::text,r.transaction_id,r.created_at FROM thesis_commerce.escrow_receipts r
 WHERE auth.uid() IS NOT NULL AND r.buyer_id=auth.uid() ORDER BY r.created_at DESC,r.id DESC LIMIT 100
$$;
CREATE FUNCTION public.my_research_purchases() RETURNS TABLE(receipt_id uuid,version_id uuid,asset_id text,gross_atomic text,transaction_id text,created_at timestamptz)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.my_escrow_purchases() $$;
REVOKE ALL ON FUNCTION thesis_commerce.my_escrow_purchases(),public.my_research_purchases() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_commerce.my_escrow_purchases(),public.my_research_purchases() TO authenticated;
CREATE INDEX research_offers_asset ON public.research_offers(asset_id);
CREATE INDEX research_entitlements_parent ON public.research_entitlements(source_entitlement_id) WHERE source_entitlement_id IS NOT NULL;
NOTIFY pgrst,'reload schema';
COMMIT;
