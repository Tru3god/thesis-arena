-- NEW paid originals only. Public preview rows keep private terms NULL.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE thesis_private.paid_settlement_terms (
 thesis_id uuid PRIMARY KEY REFERENCES public.theses(id) ON DELETE RESTRICT,
 rule text NOT NULL CHECK(rule IN ('cg_reach_close','cg_deadline_close')),
 reference jsonb NOT NULL,
 target_price numeric NOT NULL CHECK(target_price>0),
 invalidation text NOT NULL,
 receipt_source text
);
ALTER TABLE thesis_private.paid_settlement_terms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_private.paid_settlement_terms FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION thesis_private.paid_terms_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.thesis_id,NEW.rule,NEW.reference,NEW.target_price,NEW.invalidation) IS DISTINCT FROM (OLD.thesis_id,OLD.rule,OLD.reference,OLD.target_price,OLD.invalidation) THEN RAISE EXCEPTION 'Paid grading criteria are immutable'; END IF;
 IF OLD.receipt_source IS NOT NULL AND NEW.receipt_source IS DISTINCT FROM OLD.receipt_source THEN RAISE EXCEPTION 'Paid receipt is immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.paid_terms_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER paid_terms_immutable BEFORE UPDATE OR DELETE ON thesis_private.paid_settlement_terms FOR EACH ROW EXECUTE FUNCTION thesis_private.paid_terms_immutable();
CREATE FUNCTION thesis_private.settlement_subject(_id uuid) RETURNS public.theses LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; p thesis_private.paid_settlement_terms;
BEGIN
 SELECT * INTO t FROM public.theses WHERE id=_id;
 SELECT * INTO p FROM thesis_private.paid_settlement_terms WHERE thesis_id=_id;
 IF FOUND THEN
  t.settlement_rule:=p.rule; t.verification_reference:=p.reference;
  t.target_price:=p.target_price; t.invalidation:=p.invalidation;
  t.resolution_source:=p.receipt_source;
 END IF;
 RETURN t;
END $$;
REVOKE ALL ON FUNCTION thesis_private.settlement_subject(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION thesis_private.enqueue_paid_settlement(NEW public.theses) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE first_at timestamptz; r jsonb:=NEW.verification_reference; valid boolean; step integer:=thesis_private.cg_interval(r);
BEGIN
 IF NEW.settlement_rule IS NULL THEN
  IF r IS NOT NULL THEN RAISE EXCEPTION 'Only automatic predictions pin a verification reference'; END IF;
  RETURN;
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
  OR NEW.target_price IS NULL OR NEW.target_price<=0 OR NEW.expires_at IS NULL OR thesis_private.cg_floor(NEW.expires_at,step)<=first_at
  OR NEW.invalidation IS DISTINCT FROM ('Automatic rule: '||NEW.settlement_rule||'. Only CoinGecko Analyst USD closing prices (hourly for the saved coin ID; one-second for the pinned pool) and the original target/deadline decide this prediction; no additional invalidation conditions. Candles are evaluated after a 48-hour confirmation delay.')
 THEN RAISE EXCEPTION 'Analyst automatic settlement requires a saved interval/reference, numeric USD target, complete candle window and canonical criteria'; END IF;
 INSERT INTO thesis_private.settlement_jobs(thesis_id,cursor_at,next_check) VALUES(NEW.id,first_at,
  CASE WHEN NEW.settlement_rule='cg_deadline_close' THEN thesis_private.cg_floor(NEW.expires_at,step)+interval '48 hours' ELSE first_at+make_interval(secs=>step)+interval '48 hours' END);
 RETURN;
END $$;

REVOKE ALL ON FUNCTION thesis_private.enqueue_paid_settlement(public.theses) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION thesis_commerce.publish_protected(_id uuid,_data jsonb,_baseline jsonb) RETURNS TABLE(id uuid,slug text,created_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mode text:=_data->>'access_type'; preview text:=trim(_data->>'public_preview'); price bigint;
 original jsonb; images text[]; path text; metadata jsonb; prior public.theses; expiry timestamptz;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid()) THEN RAISE EXCEPTION 'Sign in and complete your profile'; END IF;
 IF mode IS NULL OR mode NOT IN ('premium','super') OR jsonb_typeof(_data)<>'object' THEN RAISE EXCEPTION 'Choose Premium or Super Thesis'; END IF;
 IF preview IS NULL OR length(preview) NOT BETWEEN 40 AND 500 OR length(trim(coalesce(_data->>'reasoning',''))) NOT BETWEEN 40 AND 4000 OR length(trim(coalesce(_data->>'invalidation',''))) NOT BETWEEN 10 AND 1000 OR length(coalesce(_data->>'target',''))>40 THEN RAISE EXCEPTION 'Invalid preview or analysis'; END IF;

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
 IF _data->>'settlement_rule' IS NOT NULL THEN
  IF _data->>'settlement_rule' NOT IN ('cg_reach_close','cg_deadline_close') OR coalesce(_data->>'target','') !~ '^[0-9]+(\.[0-9]+)?$' OR (_data->>'target')::numeric<=0 THEN RAISE EXCEPTION 'Paid automatic grading requires a positive USD target and Analyst rule'; END IF;
  original:=original||jsonb_build_object('gradingPolicy',jsonb_build_object('rule',_data->>'settlement_rule','reference',_data->'verification_reference'));
 ELSIF _data->'verification_reference' IS NOT NULL AND _data->'verification_reference'<>'null'::jsonb THEN RAISE EXCEPTION 'Manual research cannot pin an automatic policy'; END IF;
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
 IF _data->>'settlement_rule' IS NOT NULL THEN
  INSERT INTO thesis_private.paid_settlement_terms(thesis_id,rule,reference,target_price,invalidation)
  VALUES(_id,_data->>'settlement_rule',_data->'verification_reference',(_data->>'target')::numeric,trim(_data->>'invalidation'));
  PERFORM thesis_private.enqueue_paid_settlement(thesis_private.settlement_subject(_id));
 END IF;
 IF mode='premium' THEN PERFORM thesis_commerce.create_offer(_id,_id,'Lifetime access to this Premium Thesis version','solana-usdc',price::text); END IF;
 RETURN QUERY SELECT t.id,t.slug,t.created_at FROM public.theses t WHERE t.id=_id;
END $$;
CREATE OR REPLACE FUNCTION public.thesis_claim_settlements() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 WITH due AS (
  SELECT j.thesis_id FROM thesis_private.settlement_jobs j CROSS JOIN LATERAL thesis_private.settlement_subject(j.thesis_id) t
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
 INTO result FROM claimed c CROSS JOIN LATERAL thesis_private.settlement_subject(c.thesis_id) t;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.thesis_record_coingecko_settlement(_thesis_id uuid,_lease uuid,_candles jsonb DEFAULT NULL,_source text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE j thesis_private.settlement_jobs; t public.theses; first_at timestamptz; last_at timestamptz; deadline timestamptz;
 row jsonb; stamp timestamptz; seen timestamptz[]:='{}'; expected integer; hit boolean:=false; outcome text;
 source text; r jsonb; network text; full_coverage boolean; step integer; pool boolean;
BEGIN
 SELECT * INTO j FROM thesis_private.settlement_jobs WHERE thesis_id=_thesis_id FOR UPDATE;
 IF NOT FOUND OR _lease IS NULL OR j.lease IS NULL OR j.lease IS DISTINCT FROM _lease OR j.lease_until IS NULL OR j.lease_until<now() THEN RAISE EXCEPTION 'Expired or invalid settlement lease'; END IF;
 PERFORM 1 FROM public.theses WHERE id=_thesis_id FOR UPDATE;
 t:=thesis_private.settlement_subject(_thesis_id);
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
  UPDATE thesis_private.paid_settlement_terms SET receipt_source=source WHERE thesis_id=t.id;
  UPDATE public.theses SET resolved_at=now(),prediction_outcome=outcome,resolution_verified_at=now(),resolution_source=CASE WHEN t.access_type='free' THEN source ELSE 'https://thesis-arena.chidumebijustin.workers.dev/thesis/'||t.slug END,
   resolution_accuracy_eligible=true,resolution_method='automatic',resolution=CASE WHEN t.access_type<>'free' THEN 'Automatic protected CoinGecko prediction: '||outcome||'. Detailed evidence requires research access.' ELSE 'Automatic CoinGecko Analyst '||CASE WHEN pool THEN 'one-second' ELSE 'hourly' END||' USD close evaluation of the original '||t.settlement_rule||' rule after 48-hour confirmation delay: '||outcome||'.' END WHERE id=t.id;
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
-- Detailed candle evidence is not public for paid research, including direct REST reads.
CREATE POLICY paid_evidence_access ON public.thesis_settlement_evidence AS RESTRICTIVE FOR SELECT TO anon,authenticated
USING(EXISTS(SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND
 (t.access_type='free' OR thesis_commerce.can_read_publication(t.id))));
CREATE OR REPLACE FUNCTION public.thesis_settlement_status(_thesis_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
 SELECT jsonb_build_object('rule',t.settlement_rule,'method',t.resolution_method,'provider',t.verification_provider,'reference',t.verification_reference,'state',j.state,'note',j.note,'checkedAt',j.checked_at,'nextCheck',j.next_check)
 FROM thesis_private.settlement_subject(_thesis_id) t LEFT JOIN thesis_private.settlement_jobs j ON j.thesis_id=t.id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')
 AND (t.access_type='free' OR thesis_commerce.can_read_publication(t.id))
$$;
CREATE FUNCTION public.read_protected_settlement(_thesis_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; receipt jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.theses WHERE id=_thesis_id AND access_type<>'free')
 OR NOT thesis_commerce.can_read_publication(_thesis_id) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_private.paid_settlement_terms WHERE thesis_id=_thesis_id) THEN RETURN NULL; END IF;
 t:=thesis_private.settlement_subject(_thesis_id);
 IF t.resolution_verified_at IS NOT NULL THEN
  SELECT to_jsonb(e) INTO receipt FROM public.thesis_settlement_evidence e
  WHERE e.thesis_id=t.id AND e.source=t.resolution_source AND e.outcome=t.prediction_outcome ORDER BY e.created_at DESC,e.id DESC LIMIT 1;
 END IF;
 RETURN jsonb_build_object('record',jsonb_build_object('target_price',t.target_price,'position',t.position,'created_at',t.created_at,'expires_at',t.expires_at,
 'prediction_outcome',t.prediction_outcome,'resolution_verified_at',t.resolution_verified_at,'resolution_source',t.resolution_source,'resolution_accuracy_eligible',t.resolution_accuracy_eligible),
 'automatic',public.thesis_settlement_status(t.id),'receipt',receipt);
END $$;
REVOKE ALL ON FUNCTION public.read_protected_settlement(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_protected_settlement(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION thesis_commerce.read_protected(_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; body jsonb; images text[];
BEGIN
 SELECT * INTO t FROM public.theses WHERE id=_id AND access_type<>'free';
 IF NOT FOUND OR NOT thesis_commerce.can_read_version(t.protected_version_id) THEN RETURN NULL; END IF;
 SELECT c.content::jsonb,c.image_paths INTO body,images FROM thesis_commerce.version_content c WHERE c.version_id=t.protected_version_id;
 RETURN jsonb_build_object('body',body,'image_paths',images,'settlement',public.read_protected_settlement(t.id),
 'updates',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'text',u.body,'date',u.created_at) ORDER BY u.created_at,u.id),'[]') FROM public.thesis_updates u WHERE u.thesis_id=t.id),
 'comments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'text',c.body,'author',c.author_name,'handle',c.author_handle,'date',c.created_at) ORDER BY c.created_at,c.id),'[]') FROM public.thesis_comments c WHERE c.thesis_id=t.id));
END $$;

-- Manual claim paths must never supersede a new paid automatic policy.
CREATE FUNCTION thesis_private.reject_paid_automatic_claim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM thesis_private.paid_settlement_terms WHERE thesis_id=NEW.thesis_id) THEN RAISE EXCEPTION 'Automatic paid predictions use the settlement worker'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.reject_paid_automatic_claim() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER reject_paid_automatic_claim BEFORE INSERT ON public.thesis_resolution_requests FOR EACH ROW EXECUTE FUNCTION thesis_private.reject_paid_automatic_claim();
CREATE OR REPLACE FUNCTION public.thesis_profile_stats(_user_id uuid)
RETURNS TABLE(published bigint,open bigint,resolved bigint,expired bigint,eligible bigint,correct bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH records AS (
  SELECT resolved_at,expires_at,prediction_outcome,
   (resolved_at IS NOT NULL AND resolution_verified_at IS NOT NULL AND prediction_outcome IN ('correct','incorrect')
    AND resolution_source IS NOT NULL AND expires_at IS NOT NULL AND expires_at>created_at
    AND ((access_type='free' AND target_price IS NOT NULL AND target_price>0 AND length(trim(invalidation))>=10 AND resolution_accuracy_eligible IS DISTINCT FROM false)
      OR (access_type IN ('premium','super') AND resolution_method='automatic' AND resolution_accuracy_eligible=true))) qualifies
  FROM public.theses WHERE author_id=_user_id AND NOT is_demo AND status IN ('published','resolved')
 ) SELECT count(*),count(*) FILTER (WHERE resolved_at IS NULL AND (expires_at IS NULL OR expires_at>=now())),
 count(*) FILTER (WHERE resolved_at IS NOT NULL),count(*) FILTER (WHERE resolved_at IS NULL AND expires_at<now()),
 count(*) FILTER (WHERE qualifies),count(*) FILTER (WHERE qualifies AND prediction_outcome='correct') FROM records
$$;
REVOKE ALL ON FUNCTION public.thesis_profile_stats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_profile_stats(uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
