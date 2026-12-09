-- Analyst policy for NEW publications; legacy Coinbase records/jobs remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.theses ADD COLUMN verification_provider text CHECK (verification_provider='coingecko');
ALTER TABLE public.theses ADD COLUMN verification_reference jsonb;
ALTER TABLE public.theses ALTER COLUMN verification_provider SET DEFAULT 'coingecko';
ALTER TABLE public.theses DROP CONSTRAINT theses_settlement_rule_check;
ALTER TABLE public.theses ADD CONSTRAINT theses_settlement_rule_check CHECK
 (settlement_rule IN ('reach_close','deadline_close','cg_reach_close','cg_deadline_close'));
ALTER TABLE public.thesis_settlement_evidence ADD COLUMN candle_format text;
ALTER TABLE public.thesis_settlement_evidence ADD COLUMN verification_reference jsonb;

CREATE FUNCTION thesis_private.cg_interval(r jsonb) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN r->>'provider'='coingecko' AND r->'version'='2'::jsonb AND r->'confirmationDelaySeconds'='172800'::jsonb THEN
  CASE WHEN r->>'kind'='coin' AND r->'intervalSeconds'='3600'::jsonb THEN 3600
       WHEN r->>'kind'='pool' AND r->'intervalSeconds'='1'::jsonb THEN 1 END END
$$;
REVOKE ALL ON FUNCTION thesis_private.cg_interval(jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION thesis_private.cg_floor(stamp timestamptz,step integer) RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT to_timestamp(floor(extract(epoch FROM stamp)/step)*step)
$$;
REVOKE ALL ON FUNCTION thesis_private.cg_floor(timestamptz,integer) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION thesis_private.protect_verification() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.verification_provider IS DISTINCT FROM 'coingecko' THEN RAISE EXCEPTION 'New publications require CoinGecko verification'; END IF;
  IF NEW.settlement_rule IS NOT NULL AND NEW.settlement_rule NOT IN ('cg_reach_close','cg_deadline_close') THEN RAISE EXCEPTION 'Legacy oracle rules cannot be used for a new publication'; END IF;
 ELSIF (NEW.verification_provider,NEW.verification_reference) IS DISTINCT FROM (OLD.verification_provider,OLD.verification_reference) THEN
  RAISE EXCEPTION 'Published verification policy is immutable';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.protect_verification() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_verification_immutable BEFORE INSERT OR UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_verification();

CREATE OR REPLACE FUNCTION thesis_private.enqueue_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE first_at timestamptz; r jsonb:=NEW.verification_reference; valid boolean; step integer:=thesis_private.cg_interval(r);
BEGIN
 IF NEW.settlement_rule IS NULL THEN
  IF r IS NOT NULL THEN RAISE EXCEPTION 'Only automatic predictions pin a verification reference'; END IF;
  RETURN NEW;
 END IF;
 first_at:=thesis_private.cg_floor(NEW.created_at,step)+CASE WHEN NEW.created_at=thesis_private.cg_floor(NEW.created_at,step) THEN interval '0 second' ELSE make_interval(secs=>step) END;
 valid:=jsonb_typeof(r)='object' AND octet_length(r::text)<=2000 AND step IS NOT NULL;
 IF r->>'kind'='coin' THEN
  valid:=valid AND NEW.market_identity IS NULL AND NEW.market_token_id=r->>'coinId'
   AND r->>'coinId' ~ '^[a-z0-9][a-z0-9-]{0,99}$' AND r->>'coinId' NOT LIKE 'cmc-%';
 ELSIF r->>'kind'='pool' THEN
  valid:=valid AND NEW.market_token_id IS NULL AND NEW.market_identity IS NOT NULL
   AND r->>'network'=NEW.market_identity->>'network' AND r->>'side' IN ('base','quote')
   AND CASE WHEN r->>'network'='solana' THEN r->>'token'=NEW.market_identity->>'address' AND r->>'pool' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    WHEN r->>'network' IN ('ethereum','base','bsc','arbitrum','polygon') THEN lower(r->>'token')=lower(NEW.market_identity->>'address') AND r->>'pool' ~ '^0x[0-9a-fA-F]{40}$'
    ELSE false END;
 ELSE valid:=false; END IF;
 IF NOT coalesce(valid,false) OR NEW.verification_provider IS DISTINCT FROM 'coingecko'
  OR NEW.settlement_rule NOT IN ('cg_reach_close','cg_deadline_close') OR NEW.is_demo OR NEW.resolved_at IS NOT NULL
  OR coalesce(to_jsonb(NEW)->>'access_type','free')<>'free'
  OR NEW.target_price IS NULL OR NEW.target_price<=0 OR NEW.expires_at IS NULL OR thesis_private.cg_floor(NEW.expires_at,step)<=first_at
  OR NEW.invalidation IS DISTINCT FROM ('Automatic rule: '||NEW.settlement_rule||'. Only CoinGecko Analyst USD closing prices (hourly for the saved coin ID; one-second for the pinned pool) and the original target/deadline decide this prediction; no additional invalidation conditions. Candles are evaluated after a 48-hour confirmation delay.')
 THEN RAISE EXCEPTION 'Analyst automatic settlement requires a saved interval/reference, numeric USD target, complete candle window and canonical criteria'; END IF;
 INSERT INTO thesis_private.settlement_jobs(thesis_id,cursor_at,next_check) VALUES(NEW.id,first_at,
  CASE WHEN NEW.settlement_rule='cg_deadline_close' THEN thesis_private.cg_floor(NEW.expires_at,step)+interval '48 hours' ELSE first_at+make_interval(secs=>step)+interval '48 hours' END);
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.thesis_claim_settlements() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 WITH due AS (
  SELECT j.thesis_id FROM thesis_private.settlement_jobs j JOIN public.theses t ON t.id=j.thesis_id
  WHERE j.state<>'settled' AND j.next_check<=now() AND (j.lease_until IS NULL OR j.lease_until<now())
   AND t.resolved_at IS NULL AND NOT t.is_demo
   AND (t.verification_provider IS NULL OR least(thesis_private.cg_floor(now()-interval '48 hours',thesis_private.cg_interval(t.verification_reference)),thesis_private.cg_floor(t.expires_at,thesis_private.cg_interval(t.verification_reference)))>
    CASE WHEN t.settlement_rule='cg_deadline_close' THEN thesis_private.cg_floor(t.expires_at,thesis_private.cg_interval(t.verification_reference))-make_interval(secs=>thesis_private.cg_interval(t.verification_reference)) ELSE j.cursor_at END)
  ORDER BY j.next_check,j.thesis_id LIMIT 10 FOR UPDATE OF j SKIP LOCKED
 ), claimed AS (
  UPDATE thesis_private.settlement_jobs j SET lease=gen_random_uuid(),lease_until=now()+interval '5 minutes',state='checking'
  FROM due WHERE j.thesis_id=due.thesis_id RETURNING j.*
 ) SELECT coalesce(jsonb_agg(CASE WHEN t.verification_provider='coingecko' THEN
  jsonb_build_object('thesisId',t.id,'lease',c.lease,'provider','coingecko','reference',t.verification_reference,
   'start',CASE WHEN t.settlement_rule='cg_deadline_close' THEN thesis_private.cg_floor(t.expires_at,thesis_private.cg_interval(t.verification_reference))-make_interval(secs=>thesis_private.cg_interval(t.verification_reference)) ELSE c.cursor_at END,
   'end',least(thesis_private.cg_floor(now()-interval '48 hours',thesis_private.cg_interval(t.verification_reference)),thesis_private.cg_floor(t.expires_at,thesis_private.cg_interval(t.verification_reference)),
    CASE WHEN t.settlement_rule='cg_deadline_close' THEN thesis_private.cg_floor(t.expires_at,thesis_private.cg_interval(t.verification_reference)) ELSE c.cursor_at+make_interval(secs=>thesis_private.cg_interval(t.verification_reference)*CASE WHEN t.verification_reference->>'kind'='coin' THEN 744 ELSE 999 END) END))
  ELSE jsonb_build_object('thesisId',t.id,'lease',c.lease,'product',thesis_private.settlement_product(t),
   'start',CASE WHEN t.settlement_rule='deadline_close' THEN date_trunc('minute',t.expires_at)-interval '1 minute' ELSE c.cursor_at END,
   'end',least(date_trunc('minute',now()),date_trunc('minute',t.expires_at),CASE WHEN t.settlement_rule='deadline_close' THEN date_trunc('minute',t.expires_at) ELSE c.cursor_at+interval '299 minutes' END)) END),'[]'::jsonb)
 INTO result FROM claimed c JOIN public.theses t ON t.id=c.thesis_id;
 RETURN result;
END $$;

ALTER FUNCTION public.thesis_record_settlement(uuid,uuid,jsonb) RENAME TO thesis_record_legacy_settlement;
REVOKE ALL ON FUNCTION public.thesis_record_legacy_settlement(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.thesis_record_settlement(_thesis_id uuid,_lease uuid,_candles jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.theses WHERE id=_thesis_id AND verification_provider IS NOT NULL) THEN RAISE EXCEPTION 'Legacy oracle cannot settle a CoinGecko prediction'; END IF;
 RETURN public.thesis_record_legacy_settlement(_thesis_id,_lease,_candles);
END $$;
REVOKE ALL ON FUNCTION public.thesis_record_settlement(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_record_settlement(uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.thesis_record_coingecko_settlement(_thesis_id uuid,_lease uuid,_candles jsonb DEFAULT NULL,_source text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE j thesis_private.settlement_jobs; t public.theses; first_at timestamptz; last_at timestamptz; deadline timestamptz;
 row jsonb; stamp timestamptz; seen timestamptz[]:='{}'; expected integer; hit boolean:=false; outcome text;
 source text; r jsonb; network text; full_coverage boolean; step integer; pool boolean;
BEGIN
 SELECT * INTO j FROM thesis_private.settlement_jobs WHERE thesis_id=_thesis_id FOR UPDATE;
 IF NOT FOUND OR _lease IS NULL OR j.lease IS NULL OR j.lease IS DISTINCT FROM _lease OR j.lease_until IS NULL OR j.lease_until<now() THEN RAISE EXCEPTION 'Expired or invalid settlement lease'; END IF;
 SELECT * INTO t FROM public.theses WHERE id=_thesis_id FOR UPDATE;
 IF t.verification_provider IS DISTINCT FROM 'coingecko' OR t.settlement_rule NOT IN ('cg_reach_close','cg_deadline_close') THEN RAISE EXCEPTION 'CoinGecko oracle cannot settle a legacy prediction'; END IF;
 IF t.resolved_at IS NOT NULL THEN RETURN jsonb_build_object('state','settled'); END IF;
 IF _candles IS NULL THEN
  UPDATE thesis_private.settlement_jobs SET state='provider_error',note='CoinGecko Analyst unavailable; no provider or interval substitution.',checked_at=now(),next_check=now()+interval '15 minutes',lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
  RETURN jsonb_build_object('state','provider_error'); END IF;
 r:=t.verification_reference; step:=thesis_private.cg_interval(r); pool:=r->>'kind'='pool';
 IF step IS NULL THEN RAISE EXCEPTION 'Invalid saved Analyst policy'; END IF;
 IF jsonb_typeof(_candles)<>'array' OR jsonb_array_length(_candles)>999 OR octet_length(_candles::text)>150000 THEN RAISE EXCEPTION 'Invalid CoinGecko batch'; END IF;
 deadline:=thesis_private.cg_floor(t.expires_at,step);
 first_at:=CASE WHEN t.settlement_rule='cg_deadline_close' THEN deadline-make_interval(secs=>step) ELSE j.cursor_at END;
 last_at:=least(thesis_private.cg_floor(now()-interval '48 hours',step),deadline,first_at+make_interval(secs=>step*CASE WHEN pool THEN 999 ELSE 744 END));
 IF last_at<=first_at OR first_at<t.created_at OR first_at<>thesis_private.cg_floor(first_at,step) THEN RAISE EXCEPTION 'No eligible candle window after the 48-hour confirmation delay'; END IF;
 FOR row IN SELECT value FROM jsonb_array_elements(_candles) LOOP
  IF jsonb_typeof(row)<>'array' OR jsonb_array_length(row)<>(CASE WHEN pool THEN 6 ELSE 5 END) THEN RAISE EXCEPTION 'Malformed CoinGecko candle'; END IF;
  FOR i IN 0..(CASE WHEN pool THEN 5 ELSE 4 END) LOOP IF jsonb_typeof(row->i)<>'number' OR (row->>i) IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Non-numeric CoinGecko candle'; END IF; END LOOP;
  IF mod((row->>0)::numeric,step)<>0 THEN RAISE EXCEPTION 'Unaligned Analyst candle'; END IF;
  stamp:=to_timestamp((row->>0)::double precision);
  IF stamp<=first_at OR stamp>last_at OR stamp>now()-interval '48 hours' THEN RAISE EXCEPTION 'Candle outside confirmed leased window'; END IF;
  IF stamp=ANY(seen) THEN RAISE EXCEPTION 'Duplicate CoinGecko candle'; END IF;
  IF least((row->>1)::numeric,(row->>2)::numeric,(row->>3)::numeric,(row->>4)::numeric)<=0
   OR (row->>3)::numeric>(row->>2)::numeric OR (row->>1)::numeric NOT BETWEEN (row->>3)::numeric AND (row->>2)::numeric
   OR (row->>4)::numeric NOT BETWEEN (row->>3)::numeric AND (row->>2)::numeric OR (pool AND (row->>5)::numeric<=0) THEN RAISE EXCEPTION 'Inconsistent or empty CoinGecko OHLC'; END IF;
  seen:=array_append(seen,stamp);
  IF (t.position='Bullish' AND (row->>4)::numeric>=t.target_price) OR (t.position='Bearish' AND (row->>4)::numeric<=t.target_price) THEN hit:=true; END IF;
 END LOOP;
 expected:=(extract(epoch FROM last_at-first_at)/step)::integer;
 full_coverage:=cardinality(seen)=expected;
 IF hit THEN outcome:='correct'; ELSIF full_coverage AND (t.settlement_rule='cg_deadline_close' OR last_at=deadline) THEN outcome:='incorrect'; END IF;
 IF NOT pool THEN
  source:='https://pro-api.coingecko.com/api/v3/coins/'||(r->>'coinId')||'/ohlc/range?vs_currency=usd&from='||(extract(epoch FROM first_at)::bigint)||'&to='||(extract(epoch FROM last_at)::bigint)||'&interval=hourly';
 ELSE
  network:=CASE r->>'network' WHEN 'ethereum' THEN 'eth' WHEN 'polygon' THEN 'polygon_pos' ELSE r->>'network' END;
  source:='https://pro-api.coingecko.com/api/v3/onchain/networks/'||network||'/pools/'||(r->>'pool')||'/ohlcv/second?aggregate=1&limit=1000&currency=usd&token='||(r->>'token')||'&before_timestamp='||(extract(epoch FROM last_at)::bigint-1)||'&include_empty_intervals=false';
 END IF;
 IF _source IS DISTINCT FROM source THEN RAISE EXCEPTION 'Wrong CoinGecko Analyst evidence URL'; END IF;
 INSERT INTO public.thesis_settlement_evidence(thesis_id,source,range_start,range_end,candles,outcome,candle_format,verification_reference)
 VALUES(t.id,source,first_at,last_at,_candles,outcome,CASE WHEN pool THEN 'close_seconds_open_high_low_close_volume' ELSE 'close_seconds_open_high_low_close' END,r);
 IF outcome IS NOT NULL THEN
  UPDATE public.theses SET resolved_at=now(),prediction_outcome=outcome,resolution_verified_at=now(),resolution_source=source,
   resolution_accuracy_eligible=true,resolution_method='automatic',resolution='Automatic CoinGecko Analyst '||CASE WHEN pool THEN 'one-second' ELSE 'hourly' END||' USD close evaluation of the original '||t.settlement_rule||' rule after 48-hour confirmation delay: '||outcome||'.' WHERE id=t.id;
  UPDATE thesis_private.settlement_jobs SET state='settled',note='Settled from retained Analyst candle evidence after 48-hour confirmation.',checked_at=now(),lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 ELSE
  UPDATE thesis_private.settlement_jobs SET cursor_at=CASE WHEN full_coverage THEN last_at ELSE cursor_at END,
   state=CASE WHEN full_coverage THEN 'waiting' ELSE 'data_gap' END,
   note=CASE WHEN full_coverage THEN 'Confirmed Analyst closes checked; target not met. Monitoring continues after the 48-hour delay.' ELSE 'Incomplete Analyst candle coverage; no incorrect outcome inferred.' END,
   checked_at=now(),next_check=now()+CASE WHEN full_coverage THEN interval '5 minutes' ELSE interval '15 minutes' END,lease=NULL,lease_until=NULL WHERE thesis_id=t.id;
 END IF;
 RETURN jsonb_build_object('state',CASE WHEN outcome IS NOT NULL THEN 'settled' WHEN full_coverage THEN 'waiting' ELSE 'data_gap' END,'outcome',outcome);
END $$;
REVOKE ALL ON FUNCTION public.thesis_record_coingecko_settlement(uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_record_coingecko_settlement(uuid,uuid,jsonb,text) TO service_role;
CREATE OR REPLACE FUNCTION public.thesis_settlement_status(_thesis_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
 SELECT jsonb_build_object('rule',t.settlement_rule,'method',t.resolution_method,'provider',t.verification_provider,'reference',t.verification_reference,'state',j.state,'note',j.note,'checkedAt',j.checked_at,'nextCheck',j.next_check)
 FROM public.theses t LEFT JOIN thesis_private.settlement_jobs j ON j.thesis_id=t.id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')
$$;
NOTIFY pgrst,'reload schema';
-- Reviewed accuracy follows the same primary-source policy. Trusted reviewers still
-- judge free-form conditions; the attached price comparison alone does not decide them.
ALTER FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) RENAME TO thesis_review_legacy_resolution;
REVOKE ALL ON FUNCTION public.thesis_review_legacy_resolution(uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.thesis_review_resolution(_request_id uuid,_decision text,_outcome text,_notes text,_source text,_eligible boolean,_price_check jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE t public.theses; evidence_source text; valid boolean; observed timestamptz; checked timestamptz; network text; pool text;
BEGIN
 IF auth.uid() IS NULL OR NOT public.thesis_can_review() THEN RAISE EXCEPTION 'Reviewer access required' USING ERRCODE='42501'; END IF;
 SELECT thesis.* INTO t FROM public.theses thesis JOIN public.thesis_resolution_requests request ON request.thesis_id=thesis.id WHERE request.id=_request_id;
 IF t.verification_provider='coingecko' AND _decision='approved' AND _eligible THEN
  valid:=jsonb_typeof(_price_check)='object' AND octet_length(_price_check::text)<=10000
    AND _price_check->>'currency'='USD' AND (_price_check->>'target')::numeric=t.target_price
    AND (_price_check->>'price')::numeric>0 AND (_price_check->>'price')::numeric=(_price_check->'candle'->>4)::numeric
    AND _price_check->>'mode' IN ('latest_close','deadline') AND _price_check->'confirmationDelaySeconds'='172800'::jsonb;
  evidence_source:=_price_check->>'source';
  observed:=(_price_check->>'observedAt')::timestamptz; checked:=(_price_check->>'checkedAt')::timestamptz;
  IF t.market_identity IS NULL THEN
    valid:=valid AND _price_check->>'provider'='coingecko-coin' AND _price_check->>'product'=t.market_token_id
      AND _price_check->'intervalSeconds'='3600'::jsonb AND jsonb_array_length(_price_check->'candle')=5 AND observed=to_timestamp((_price_check->'candle'->>0)::double precision)
      AND evidence_source = ('https://pro-api.coingecko.com/api/v3/coins/'||t.market_token_id||'/ohlc/range?vs_currency=usd&from='||extract(epoch FROM observed-interval '1 hour')::bigint||'&to='||extract(epoch FROM observed)::bigint||'&interval=hourly');
  ELSE
    network:=CASE t.market_identity->>'network' WHEN 'ethereum' THEN 'eth' WHEN 'polygon' THEN 'polygon_pos' ELSE t.market_identity->>'network' END;
    pool:=_price_check->'pool'->>'address';
    valid:=valid AND _price_check->>'provider'='coingecko-onchain'
      AND _price_check->'identity'->>'network'=t.market_identity->>'network'
      AND _price_check->'pool'->>'network'=t.market_identity->>'network'
      AND _price_check->'intervalSeconds'='1'::jsonb AND _price_check->>'candleFormat'='close_seconds_open_high_low_close_volume' AND jsonb_array_length(_price_check->'candle')=6 AND (_price_check->'candle'->>5)::numeric>0
      AND observed=to_timestamp((_price_check->'candle'->>0)::double precision)
      AND CASE WHEN network='solana' THEN pool ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' ELSE pool ~ '^0x[0-9a-fA-F]{40}$' END
      AND _price_check->>'tokenSide' IN ('base','quote')
      AND evidence_source = ('https://pro-api.coingecko.com/api/v3/onchain/networks/'||network||'/pools/'||pool||'/ohlcv/second?aggregate=1&limit=1000&currency=usd&token='||(t.market_identity->>'address')||'&before_timestamp='||(extract(epoch FROM observed)::bigint-1)||'&include_empty_intervals=false')
      AND CASE WHEN t.market_identity->>'network'='solana' THEN _price_check->'identity'->>'address'=t.market_identity->>'address'
        ELSE lower(_price_check->'identity'->>'address')=lower(t.market_identity->>'address') END;
  END IF;
  valid:=valid AND evidence_source ~ '^https://pro-api\.coingecko\.com/api/v3/';
  valid:=valid AND observed-make_interval(secs=>(_price_check->>'intervalSeconds')::integer)>=t.created_at AND observed<=least(t.expires_at,now()-interval '48 hours')
    AND checked>=now()-interval '5 minutes' AND checked<=now()+interval '1 minute';
  IF NOT coalesce(valid,false) THEN RAISE EXCEPTION 'New accuracy results require fresh confirmed original-identity CoinGecko Analyst evidence'; END IF;
  _source:=evidence_source;
 END IF;
 RETURN public.thesis_review_legacy_resolution(_request_id,_decision,_outcome,_notes,_source,_eligible,_price_check);
END $$;
REVOKE ALL ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) TO authenticated;
COMMIT;
