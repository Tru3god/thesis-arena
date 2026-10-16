-- Additive escrow linkage. Existing drafts, commerce accounting and balances are preserved.
-- Devnet only, disabled by default. This migration cannot enable real-money funding.
BEGIN;
CREATE SCHEMA IF NOT EXISTS thesis_bounties;
REVOKE ALL ON SCHEMA thesis_bounties FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA thesis_bounties TO service_role;
CREATE TABLE thesis_bounties.deployment (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 network text NOT NULL DEFAULT 'solana-devnet' CHECK(network='solana-devnet'),
 genesis text NOT NULL CHECK(genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'),
 program_address text NOT NULL,
 mint_address text NOT NULL CHECK(mint_address='4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'),
 reviewer_address text NOT NULL,
 gateway_address text NOT NULL,
 treasury_address text NOT NULL
);
INSERT INTO thesis_bounties.deployment(genesis,program_address,mint_address,reviewer_address,gateway_address,treasury_address)
VALUES ('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG','AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1','4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU','Agh2g9CxvFqVnoBkqA9ZgNWRHsUWJmKJkd8JQZfpM3y9','8cZeGKCLtf4gcwozRr4Fnku5nyBSBhjUwG78NzjUkr1r','2R7orqQFKWQoxj8QdE4oksdA2SxRZazyCjKobjTBYg8X');
ALTER TABLE thesis_bounties.deployment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_bounties.deployment FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.research_bounty_funding (
 request_id uuid PRIMARY KEY REFERENCES public.research_request_drafts(id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 revision integer NOT NULL,
 network text NOT NULL CHECK(network='solana-devnet'),
 genesis text NOT NULL,
 program_address text NOT NULL,
 mint_address text NOT NULL,
 host_address text NOT NULL,
 reviewer_address text NOT NULL,
 gateway_address text NOT NULL,
 treasury_address text NOT NULL,
 escrow_address text NOT NULL,
 vault_address text NOT NULL,
 manifest text NOT NULL,
 terms_hash text NOT NULL CHECK(terms_hash ~ '^[0-9a-f]{64}$'),
 gross_slots bigint[] NOT NULL CHECK(cardinality(gross_slots) BETWEEN 1 AND 50),
 deadline timestamptz NOT NULL,
 review_until timestamptz NOT NULL,
 settle_after timestamptz NOT NULL,
 funding_signature text,
 funded_at timestamptz,
 chain_slot bigint,
 chain_state jsonb,
 observed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(network,escrow_address), UNIQUE(network,vault_address), UNIQUE(network,funding_signature),
 CHECK(review_until=deadline+interval '14 days' AND settle_after=review_until+interval '7 days'),
 CHECK((funding_signature IS NULL AND funded_at IS NULL AND chain_slot IS NULL AND chain_state IS NULL AND observed_at IS NULL)
 OR (funding_signature IS NOT NULL AND funding_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' AND funded_at IS NOT NULL AND chain_slot IS NOT NULL AND chain_slot>=0 AND chain_state IS NOT NULL AND observed_at IS NOT NULL))
);
CREATE INDEX research_bounty_funding_owner ON public.research_bounty_funding(user_id,created_at DESC,request_id);
CREATE INDEX research_bounty_funding_recent ON public.research_bounty_funding(funded_at DESC,request_id) WHERE funded_at IS NOT NULL;
ALTER TABLE public.research_bounty_funding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_bounty_funding FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.research_bounty_funding TO anon,authenticated;
CREATE POLICY research_bounty_funding_read ON public.research_bounty_funding FOR SELECT TO anon,authenticated
 USING(funded_at IS NOT NULL OR user_id=(SELECT auth.uid()));
-- Freeze draft edits/deletes as soon as its immutable funding intent is created.
-- Locking the draft in preparation serializes against concurrent edits and deletion.
CREATE FUNCTION thesis_bounties.freeze_linked_draft() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.research_bounty_funding WHERE request_id=OLD.id) THEN
  RAISE EXCEPTION 'This request is linked to escrow and cannot be edited or deleted';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.freeze_linked_draft() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER freeze_research_bounty_draft BEFORE UPDATE OR DELETE ON public.research_request_drafts
 FOR EACH ROW EXECUTE FUNCTION thesis_bounties.freeze_linked_draft();

CREATE FUNCTION thesis_bounties.prepare(_user_id uuid,_session_id uuid,_request_id uuid,_revision integer,_host text,_escrow text,_vault text)
RETURNS SETOF public.research_bounty_funding LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.research_request_drafts; c thesis_bounties.deployment; old public.research_bounty_funding; slots bigint[]; doc text;
BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 SELECT * INTO STRICT c FROM thesis_bounties.deployment WHERE singleton FOR SHARE;
 IF NOT c.enabled THEN RAISE EXCEPTION 'Bounty funding is disabled'; END IF;
 SELECT * INTO STRICT d FROM public.research_request_drafts WHERE id=_request_id AND user_id=_user_id FOR UPDATE;
 IF d.revision<>_revision OR d.kind<>'bounty' THEN RAISE EXCEPTION 'Reload the bounty draft'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.user_embedded_wallets WHERE user_id=_user_id AND chain_type='solana' AND status='ready' AND address=_host) THEN RAISE EXCEPTION 'Wallet ownership required'; END IF;
 IF _host IN(c.reviewer_address,c.gateway_address,c.treasury_address) OR _escrow !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' OR _vault !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' THEN RAISE EXCEPTION 'Invalid escrow identities'; END IF;
 SELECT * INTO old FROM public.research_bounty_funding WHERE request_id=d.id;
 IF FOUND THEN
  IF old.host_address<>_host OR old.escrow_address<>_escrow OR old.vault_address<>_vault OR old.program_address<>c.program_address THEN RAISE EXCEPTION 'Funding intent cannot change'; END IF;
  RETURN NEXT old; RETURN;
 END IF;
 IF d.deadline<=now() THEN RAISE EXCEPTION 'Submission deadline has passed'; END IF;
 SELECT array_agg(d.budget_atomic/d.winner_count+CASE WHEN i<d.budget_atomic%d.winner_count THEN 1 ELSE 0 END ORDER BY i)
 INTO slots FROM generate_series(0,d.winner_count-1) i;
 -- Hash the exact stored UTF-8 document, not a later JSON serialization.
 doc:=jsonb_build_object('version',1,'purpose','thesis-research-bounty','network',c.network,'genesis',c.genesis,
 'program',c.program_address,'mint',c.mint_address,'host',_host,'reviewer',c.reviewer_address,'gateway',c.gateway_address,'treasury',c.treasury_address,'requestId',d.id,'userId',d.user_id,'revision',d.revision,
 'title',d.title,'brief',d.brief,'deliverables',d.deliverables,'judgingCriteria',d.judging_criteria,'topic',d.topic,
 'visibility',d.result_visibility,'deadline',extract(epoch FROM date_trunc('second',d.deadline))::bigint,
 'feeBps',200,'reviewSeconds',1209600,'appealSeconds',604800,'grossSlots',to_jsonb(slots))::text;
 INSERT INTO public.research_bounty_funding(request_id,user_id,revision,network,genesis,program_address,mint_address,host_address,
 reviewer_address,gateway_address,treasury_address,escrow_address,vault_address,manifest,terms_hash,gross_slots,deadline,review_until,settle_after)
 VALUES(d.id,d.user_id,d.revision,c.network,c.genesis,c.program_address,c.mint_address,_host,c.reviewer_address,c.gateway_address,c.treasury_address,
 _escrow,_vault,doc,encode(sha256(convert_to(doc,'UTF8')),'hex'),slots,date_trunc('second',d.deadline),date_trunc('second',d.deadline)+interval '14 days',date_trunc('second',d.deadline)+interval '21 days');
 RETURN QUERY SELECT * FROM public.research_bounty_funding WHERE request_id=d.id;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.prepare(uuid,uuid,uuid,integer,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_bounties.prepare(uuid,uuid,uuid,integer,text,text,text) TO service_role;
CREATE FUNCTION public.prepare_research_bounty_funding(_user_id uuid,_session_id uuid,_request_id uuid,_revision integer,_host text,_escrow text,_vault text)
RETURNS SETOF public.research_bounty_funding LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_bounties.prepare(_user_id,_session_id,_request_id,_revision,_host,_escrow,_vault)
$$;
REVOKE ALL ON FUNCTION public.prepare_research_bounty_funding(uuid,uuid,uuid,integer,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_research_bounty_funding(uuid,uuid,uuid,integer,text,text,text) TO service_role;

-- This is an ingestion API for already verified chain evidence, never a client payment assertion.
CREATE FUNCTION thesis_bounties.record(_user_id uuid,_session_id uuid,_request_id uuid,_signature text,_slot bigint,_funded_at timestamptz,_state jsonb)
RETURNS SETOF public.research_bounty_funding LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.research_bounty_funding; s jsonb; n integer:=0; paid bigint:=0; refunded bigint:=0; held bigint:=0; gross bigint;
BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 PERFORM 1 FROM thesis_bounties.deployment WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Bounty funding is disabled'; END IF;
 SELECT * INTO STRICT r FROM public.research_bounty_funding WHERE request_id=_request_id AND user_id=_user_id FOR UPDATE;
 IF _signature IS NULL OR _signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' OR _slot IS NULL OR _slot<0 OR _funded_at IS NULL OR _funded_at>now()+interval '5 minutes' OR _funded_at<r.created_at-interval '5 minutes' OR _funded_at>=r.deadline THEN RAISE EXCEPTION 'Invalid finalized receipt'; END IF;
 IF r.funding_signature IS NOT NULL AND (r.funding_signature<>_signature OR r.funded_at<>_funded_at) THEN RAISE EXCEPTION 'Funding receipt cannot change'; END IF;
 IF r.chain_slot IS NOT NULL AND _slot<r.chain_slot THEN RAISE EXCEPTION 'Stale chain evidence'; END IF;
 IF r.chain_slot=_slot AND r.chain_state IS DISTINCT FROM _state THEN RAISE EXCEPTION 'Conflicting chain evidence'; END IF;
 IF _state IS NULL OR jsonb_typeof(_state->'slots') IS DISTINCT FROM 'array' OR jsonb_array_length(_state->'slots')<>cardinality(r.gross_slots)
 OR jsonb_typeof(_state->'disputed') IS DISTINCT FROM 'boolean' OR jsonb_typeof(_state->'cancelled') IS DISTINCT FROM 'boolean'
 OR jsonb_typeof(_state->'refunded') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid escrow state'; END IF;
 IF r.chain_state IS NOT NULL AND (((r.chain_state->>'cancelled')::boolean AND NOT (_state->>'cancelled')::boolean) OR ((r.chain_state->>'refunded')::boolean AND NOT (_state->>'refunded')::boolean)) THEN RAISE EXCEPTION 'Terminal state cannot regress'; END IF;
 FOR s IN SELECT value FROM jsonb_array_elements(_state->'slots') LOOP
  n:=n+1; gross:=(s->>'gross')::bigint;
  IF r.chain_state IS NOT NULL AND (r.chain_state->'slots'->(n-1)->>'state')::integer IN(2,3) AND (r.chain_state->'slots'->(n-1)) IS DISTINCT FROM s THEN RAISE EXCEPTION 'Terminal reward cannot change'; END IF;
  IF gross IS DISTINCT FROM r.gross_slots[n] OR (s->>'state')::integer NOT BETWEEN 0 AND 3 OR s->>'state' IS NULL THEN RAISE EXCEPTION 'Invalid reward slot'; END IF;
  IF (s->>'state')::integer=2 THEN paid:=paid+gross;
  ELSIF (s->>'state')::integer=3 THEN refunded:=refunded+gross;
  ELSE held:=held+gross; END IF;
 END LOOP;
 IF (_state->>'remaining')::bigint IS DISTINCT FROM held OR paid+refunded+held<>(SELECT sum(x) FROM unnest(r.gross_slots) x) THEN RAISE EXCEPTION 'Escrow conservation failed'; END IF;
 IF (paid>0 OR (refunded>0 AND NOT (_state->>'cancelled')::boolean)) AND now()<r.settle_after THEN RAISE EXCEPTION 'Settlement is premature'; END IF;
 IF (_state->>'cancelled')::boolean AND (paid>0 OR held>0 OR NOT (_state->>'refunded')::boolean) THEN RAISE EXCEPTION 'Invalid cancellation'; END IF;
 IF (_state->>'disputed')::boolean AND (paid>0 OR refunded>0) THEN RAISE EXCEPTION 'Disputed funds cannot settle'; END IF;
 UPDATE public.research_bounty_funding SET funding_signature=_signature,funded_at=_funded_at,chain_slot=_slot,chain_state=_state,observed_at=now() WHERE request_id=r.request_id;
 RETURN QUERY SELECT * FROM public.research_bounty_funding WHERE request_id=r.request_id;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.record(uuid,uuid,uuid,text,bigint,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_bounties.record(uuid,uuid,uuid,text,bigint,timestamptz,jsonb) TO service_role;
CREATE FUNCTION public.record_research_bounty_funding(_user_id uuid,_session_id uuid,_request_id uuid,_signature text,_slot bigint,_funded_at timestamptz,_state jsonb)
RETURNS SETOF public.research_bounty_funding LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_bounties.record(_user_id,_session_id,_request_id,_signature,_slot,_funded_at,_state)
$$;
REVOKE ALL ON FUNCTION public.record_research_bounty_funding(uuid,uuid,uuid,text,bigint,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_research_bounty_funding(uuid,uuid,uuid,text,bigint,timestamptz,jsonb) TO service_role;
-- Public brief read access only after verified funding. Existing owner policies stay intact.
CREATE POLICY funded_bounty_brief_read ON public.research_request_drafts FOR SELECT TO anon,authenticated
 USING(EXISTS(SELECT 1 FROM public.research_bounty_funding f WHERE f.request_id=research_request_drafts.id AND f.funded_at IS NOT NULL));
GRANT SELECT ON public.research_request_drafts TO anon;
COMMIT;
