-- Opt-in rules for NEW predictions. No historical criteria or results are rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.theses ADD COLUMN settlement_rule text CHECK (settlement_rule IN ('reach_close','deadline_close'));
ALTER TABLE public.theses ADD COLUMN resolution_method text CHECK (resolution_method IN ('automatic','independent'));
CREATE POLICY thesis_no_self_settlement ON public.theses AS RESTRICTIVE FOR INSERT TO anon,authenticated WITH CHECK (resolution_method IS NULL);
CREATE TABLE thesis_private.settlement_jobs (
 thesis_id uuid PRIMARY KEY REFERENCES public.theses(id) ON DELETE RESTRICT,
 cursor_at timestamptz NOT NULL, next_check timestamptz NOT NULL DEFAULT now(),
 lease uuid, lease_until timestamptz, checked_at timestamptz,
 state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','checking','data_gap','provider_error','settled')),
 note text NOT NULL DEFAULT 'Waiting for completed price candles.'
);
ALTER TABLE thesis_private.settlement_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_private.settlement_jobs FROM PUBLIC,anon,authenticated;
CREATE INDEX settlement_jobs_due ON thesis_private.settlement_jobs(next_check,thesis_id) WHERE state<>'settled';
CREATE TABLE public.thesis_settlement_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
 source text NOT NULL, range_start timestamptz NOT NULL, range_end timestamptz NOT NULL,
 candles jsonb NOT NULL, outcome text CHECK (outcome IN ('correct','incorrect')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settlement_evidence_thesis ON public.thesis_settlement_evidence(thesis_id,created_at,id);
ALTER TABLE public.thesis_settlement_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_settlement_evidence FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.thesis_settlement_evidence TO anon,authenticated;
CREATE POLICY settlement_evidence_read ON public.thesis_settlement_evidence FOR SELECT TO anon,authenticated
 USING (EXISTS (SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')));
CREATE FUNCTION thesis_private.settlement_product(t public.theses) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN t.market_identity IS NULL THEN CASE
 WHEN t.market_token_id='bitcoin' AND lower(t.asset)='bitcoin' AND t.ticker='BTC' THEN 'BTC-USD'
 WHEN t.market_token_id='ethereum' AND lower(t.asset)='ethereum' AND t.ticker='ETH' THEN 'ETH-USD'
 WHEN t.market_token_id='solana' AND lower(t.asset)='solana' AND t.ticker='SOL' THEN 'SOL-USD'
 WHEN t.market_token_id='cardano' AND lower(t.asset)='cardano' AND t.ticker='ADA' THEN 'ADA-USD'
 WHEN t.market_token_id='avalanche-2' AND lower(t.asset)='avalanche' AND t.ticker='AVAX' THEN 'AVAX-USD'
 WHEN t.market_token_id='ripple' AND lower(t.asset) IN ('xrp','ripple') AND t.ticker='XRP' THEN 'XRP-USD'
 WHEN t.market_token_id='zcash' AND lower(t.asset)='zcash' AND t.ticker='ZEC' THEN 'ZEC-USD' END END
$$;
REVOKE ALL ON FUNCTION thesis_private.settlement_product(public.theses) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION thesis_private.enqueue_settlement() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE first_minute timestamptz;
BEGIN
 IF NEW.settlement_rule IS NULL THEN RETURN NEW; END IF;
 first_minute:=date_trunc('minute',NEW.created_at)+CASE WHEN NEW.created_at=date_trunc('minute',NEW.created_at) THEN interval '0 minutes' ELSE interval '1 minute' END;
 IF NEW.is_demo OR NEW.resolved_at IS NOT NULL OR NEW.target_price IS NULL OR NEW.target_price<=0
 OR NEW.expires_at IS NULL OR date_trunc('minute',NEW.expires_at)<=first_minute
 OR thesis_private.settlement_product(NEW) IS NULL
 OR NEW.invalidation IS DISTINCT FROM ('Automatic rule: '||NEW.settlement_rule||'. Only Coinbase USD one-minute closing prices and the original target/deadline decide this prediction; no additional invalidation conditions.')
 THEN RAISE EXCEPTION 'Automatic settlement requires a supported saved token, numeric USD target, valid deadline and the canonical price-only criteria'; END IF;
 INSERT INTO thesis_private.settlement_jobs(thesis_id,cursor_at,next_check) VALUES(NEW.id,first_minute,
 CASE WHEN NEW.settlement_rule='deadline_close' THEN NEW.expires_at ELSE now()+interval '5 minutes' END);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.enqueue_settlement() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_enqueue_settlement AFTER INSERT ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.enqueue_settlement();
CREATE FUNCTION thesis_private.protect_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='thesis_settlement_evidence' THEN RAISE EXCEPTION 'Automatic evidence is append-only'; END IF;
 IF NEW.settlement_rule IS DISTINCT FROM OLD.settlement_rule THEN RAISE EXCEPTION 'Published settlement criteria are immutable'; END IF;
 IF OLD.settlement_rule IS NOT NULL AND OLD.resolved_at IS NULL AND NEW.resolved_at IS NOT NULL AND NEW.resolution_method IS DISTINCT FROM 'automatic' THEN RAISE EXCEPTION 'Automatic predictions must be settled by the automatic worker'; END IF;
 IF OLD.resolution_method IS NOT NULL AND (NEW.resolution_method,NEW.prediction_outcome,NEW.resolved_at,NEW.resolution_verified_at,NEW.resolution_source,NEW.resolution_accuracy_eligible,NEW.resolution)
 IS DISTINCT FROM (OLD.resolution_method,OLD.prediction_outcome,OLD.resolved_at,OLD.resolution_verified_at,OLD.resolution_source,OLD.resolution_accuracy_eligible,OLD.resolution)
 THEN RAISE EXCEPTION 'Completed automatic settlement is immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.protect_settlement() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_settlement_immutable BEFORE UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_settlement();
CREATE TRIGGER settlement_evidence_immutable BEFORE UPDATE OR DELETE ON public.thesis_settlement_evidence FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_settlement();
CREATE FUNCTION public.thesis_claim_settlements() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 WITH due AS (
 SELECT j.thesis_id FROM thesis_private.settlement_jobs j JOIN public.theses t ON t.id=j.thesis_id
 WHERE j.state<>'settled' AND j.next_check<=now() AND (j.lease_until IS NULL OR j.lease_until<now())
 AND t.resolved_at IS NULL AND NOT t.is_demo ORDER BY j.next_check,j.thesis_id LIMIT 10 FOR UPDATE OF j SKIP LOCKED
 ), claimed AS (
 UPDATE thesis_private.settlement_jobs j SET lease=gen_random_uuid(),lease_until=now()+interval '5 minutes',state='checking'
 FROM due WHERE j.thesis_id=due.thesis_id RETURNING j.*
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('thesisId',t.id,'lease',c.lease,'product',thesis_private.settlement_product(t),
 'start',CASE WHEN t.settlement_rule='deadline_close' THEN date_trunc('minute',t.expires_at)-interval '1 minute' ELSE c.cursor_at END,
 'end',least(date_trunc('minute',now()),date_trunc('minute',t.expires_at),CASE WHEN t.settlement_rule='deadline_close' THEN date_trunc('minute',t.expires_at) ELSE c.cursor_at+interval '299 minutes' END))), '[]'::jsonb)
 INTO result FROM claimed c JOIN public.theses t ON t.id=c.thesis_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.thesis_claim_settlements() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_claim_settlements() TO service_role;
-- No outcome supplied by caller: the database validates raw closed candles and calculates it.
CREATE FUNCTION public.thesis_record_settlement(_thesis_id uuid,_lease uuid,_candles jsonb DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j thesis_private.settlement_jobs; t public.theses; start_at timestamptz; end_at timestamptz; deadline timestamptz;
 row jsonb; stamp timestamptz; close_price numeric; low_price numeric; high_price numeric;
 seen timestamptz[]:='{}'; count_expected integer; hit boolean:=false; outcome text; source text;
BEGIN
 SELECT * INTO j FROM thesis_private.settlement_jobs WHERE thesis_id=_thesis_id FOR UPDATE;
 IF NOT FOUND OR _lease IS NULL OR j.lease IS NULL OR j.lease_until IS NULL OR j.lease IS DISTINCT FROM _lease OR j.lease_until<now() THEN RAISE EXCEPTION 'Expired or invalid settlement lease'; END IF;
 SELECT * INTO t FROM public.theses WHERE id=_thesis_id FOR UPDATE;
 IF t.resolved_at IS NOT NULL THEN
 UPDATE thesis_private.settlement_jobs SET state='settled',lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 RETURN jsonb_build_object('state','settled'); END IF;
 IF _candles IS NULL THEN
 UPDATE thesis_private.settlement_jobs SET state='provider_error',note='Price provider unavailable; no outcome inferred.',checked_at=now(),next_check=now()+interval '15 minutes',lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 RETURN jsonb_build_object('state','provider_error'); END IF;
 IF jsonb_typeof(_candles)<>'array' OR jsonb_array_length(_candles)>301 OR octet_length(_candles::text)>100000 THEN RAISE EXCEPTION 'Invalid candle batch'; END IF;
 deadline:=date_trunc('minute',t.expires_at);
 start_at:=CASE WHEN t.settlement_rule='deadline_close' THEN deadline-interval '1 minute' ELSE j.cursor_at END;
 end_at:=least(date_trunc('minute',now()),deadline,start_at+interval '299 minutes');
 IF end_at<=start_at THEN RAISE EXCEPTION 'No fully closed candle available'; END IF;
 FOR row IN SELECT value FROM jsonb_array_elements(_candles) LOOP
 IF jsonb_typeof(row)<>'array' OR jsonb_array_length(row)<>6 THEN RAISE EXCEPTION 'Malformed candle'; END IF;
 FOR i IN 0..5 LOOP
 IF jsonb_typeof(row->i)<>'number' OR (row->>i) IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Non-numeric candle'; END IF;
 END LOOP;
 IF mod((row->>0)::numeric,60)<>0 THEN RAISE EXCEPTION 'Unaligned candle'; END IF;
 stamp:=to_timestamp((row->>0)::double precision);
 -- Coinbase can return extra candles outside the requested window. Never use them.
 IF stamp<start_at OR stamp>=end_at THEN CONTINUE; END IF;
 IF stamp=ANY(seen) THEN RAISE EXCEPTION 'Duplicate candle'; END IF;
 seen:=array_append(seen,stamp);
 low_price:=(row->>1)::numeric; high_price:=(row->>2)::numeric; close_price:=(row->>4)::numeric;
 IF low_price<=0 OR high_price<low_price OR close_price<low_price OR close_price>high_price
 OR (row->>3)::numeric<low_price OR (row->>3)::numeric>high_price OR (row->>5)::numeric<0 THEN RAISE EXCEPTION 'Inconsistent candle'; END IF;
 IF (t.position='Bullish' AND close_price>=t.target_price) OR (t.position='Bearish' AND close_price<=t.target_price) THEN hit:=true; END IF;
 END LOOP;
 count_expected:=(extract(epoch FROM end_at-start_at)/60)::integer;
 IF hit THEN outcome:='correct';
 ELSIF cardinality(seen)=count_expected AND (t.settlement_rule='deadline_close' OR end_at=deadline) THEN outcome:='incorrect'; END IF;
 source:='https://api.exchange.coinbase.com/products/'||thesis_private.settlement_product(t)||'/candles?granularity=60&start='||to_char(start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')||'&end='||to_char(end_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
 INSERT INTO public.thesis_settlement_evidence(thesis_id,source,range_start,range_end,candles,outcome) VALUES(t.id,source,start_at,end_at,_candles,outcome);
 IF outcome IS NOT NULL THEN
 UPDATE public.theses SET resolved_at=now(),prediction_outcome=outcome,resolution_verified_at=now(),resolution_source=source,
 resolution_accuracy_eligible=true,resolution_method='automatic',resolution='Automatic Coinbase USD one-minute close evaluation of the original '||t.settlement_rule||' rule: '||outcome||'.' WHERE id=t.id;
 UPDATE thesis_private.settlement_jobs SET state='settled',note='Automatically settled from recorded closed-candle evidence.',checked_at=now(),lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 ELSE
 UPDATE thesis_private.settlement_jobs SET cursor_at=CASE WHEN cardinality(seen)=count_expected THEN end_at ELSE cursor_at END,
 state=CASE WHEN cardinality(seen)=count_expected THEN 'waiting' ELSE 'data_gap' END,
 note=CASE WHEN cardinality(seen)=count_expected THEN 'Target not reached in the checked interval; monitoring continues.' ELSE 'Historical candle coverage is incomplete; no incorrect outcome inferred.' END,
 checked_at=now(),next_check=now()+CASE WHEN cardinality(seen)=count_expected THEN interval '5 minutes' ELSE interval '15 minutes' END,
 lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 END IF;
 RETURN jsonb_build_object('state',CASE WHEN outcome IS NOT NULL THEN 'settled' WHEN cardinality(seen)=count_expected THEN 'waiting' ELSE 'data_gap' END,'outcome',outcome);
END $$;
REVOKE ALL ON FUNCTION public.thesis_record_settlement(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_record_settlement(uuid,uuid,jsonb) TO service_role;
CREATE FUNCTION public.thesis_settlement_status(_thesis_id uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('rule',t.settlement_rule,'method',t.resolution_method,'state',j.state,'note',j.note,'checkedAt',j.checked_at,'nextCheck',j.next_check)
 FROM public.theses t LEFT JOIN thesis_private.settlement_jobs j ON j.thesis_id=t.id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')
$$;
REVOKE ALL ON FUNCTION public.thesis_settlement_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_settlement_status(uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
