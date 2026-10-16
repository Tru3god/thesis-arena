-- Devnet host award proposals only. No funding/payout/reviewer powers are enabled.
BEGIN;
ALTER TABLE thesis_bounties.deployment ADD COLUMN awards_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE public.research_bounty_award_proposals (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES public.research_bounty_funding(request_id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 submission_id uuid NOT NULL REFERENCES public.research_bounty_submissions(id) ON DELETE RESTRICT,
 slot_index integer NOT NULL CHECK(slot_index BETWEEN 0 AND 49),
 researcher_address text NOT NULL,
 content_hash text NOT NULL CHECK(content_hash ~ '^[0-9a-f]{64}$'),
 gross_atomic bigint NOT NULL CHECK(gross_atomic>0),
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN('prepared','submitted','confirmed','expired')),
 unsigned_wire text, signed_wire text, signature text UNIQUE CHECK(signature IS NULL OR signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 blockhash text, fee_lamports bigint CHECK(fee_lamports IS NULL OR fee_lamports>=0),
 expires_at timestamptz, confirmed_at timestamptz, chain_slot bigint,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((unsigned_wire IS NULL AND blockhash IS NULL AND fee_lamports IS NULL AND expires_at IS NULL) OR (unsigned_wire IS NOT NULL AND blockhash IS NOT NULL AND fee_lamports IS NOT NULL AND expires_at IS NOT NULL)),
 CHECK(status NOT IN('submitted','confirmed') OR (signed_wire IS NOT NULL AND signature IS NOT NULL)),
 CHECK(status<>'confirmed' OR (confirmed_at IS NOT NULL AND chain_slot IS NOT NULL AND chain_slot>=0))
);
CREATE UNIQUE INDEX research_award_one_pending ON public.research_bounty_award_proposals(request_id) WHERE status IN('prepared','submitted');
CREATE INDEX research_award_host_history ON public.research_bounty_award_proposals(user_id,request_id,created_at DESC,id);
CREATE INDEX research_award_submission ON public.research_bounty_award_proposals(submission_id);
ALTER TABLE public.research_bounty_award_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_bounty_award_proposals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.research_bounty_award_proposals TO authenticated;
CREATE POLICY research_award_host_read ON public.research_bounty_award_proposals FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
CREATE FUNCTION thesis_bounties.award_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_award_proposals LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f public.research_bounty_funding; s public.research_bounty_submissions; r public.research_bounty_award_proposals; idx integer; state jsonb;
BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 PERFORM 1 FROM thesis_bounties.deployment WHERE singleton AND awards_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Award proposals are disabled'; END IF;
 SELECT * INTO STRICT f FROM public.research_bounty_funding WHERE request_id=_request_id AND user_id=_user_id AND funded_at IS NOT NULL FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.user_embedded_wallets WHERE user_id=_user_id AND chain_type='solana' AND status='ready' AND address=f.host_address) THEN RAISE EXCEPTION 'Host wallet required'; END IF;
 SELECT * INTO r FROM public.research_bounty_award_proposals WHERE id=_id FOR UPDATE;
 IF FOUND AND (r.request_id<>_request_id OR r.user_id<>_user_id) THEN RAISE EXCEPTION 'Proposal ownership cannot change'; END IF;
 IF _action='prepare' THEN
  idx:=(_payload->>'slot')::integer;
  SELECT * INTO STRICT s FROM public.research_bounty_submissions WHERE id=(_payload->>'submissionId')::uuid AND request_id=f.request_id AND status='confirmed';
  IF r.id IS NOT NULL THEN
   IF r.submission_id<>s.id OR r.slot_index IS DISTINCT FROM idx THEN RAISE EXCEPTION 'Proposal selection cannot change'; END IF;
   RETURN NEXT r; RETURN;
  END IF;
  state:=_payload->'state';
  IF now()<f.deadline OR now()>=f.review_until OR state IS NULL OR state->>'cancelled' IS DISTINCT FROM 'false' OR state->>'disputed' IS DISTINCT FROM 'false' OR coalesce(state->>'reviewLocked','false')<>'false' THEN RAISE EXCEPTION 'Outside original review window'; END IF;
  IF idx IS NULL OR idx<0 OR idx>=cardinality(f.gross_slots) OR jsonb_typeof(state->'slots') IS DISTINCT FROM 'array' OR jsonb_array_length(state->'slots')<>cardinality(f.gross_slots)
  OR (state->'slots'->idx->>'state')::integer IS NULL OR (state->'slots'->idx->>'state')::integer NOT IN(0,1) OR (state->'slots'->idx->>'gross')::bigint IS DISTINCT FROM f.gross_slots[idx+1] THEN RAISE EXCEPTION 'Invalid reward slot'; END IF;
  IF s.user_id=f.user_id OR s.confirmed_at>=f.deadline OR s.researcher_address IN(f.host_address,f.gateway_address,f.reviewer_address,f.treasury_address) THEN RAISE EXCEPTION 'Ineligible researcher'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(state->'slots') WITH ORDINALITY a(value,n) WHERE n<>idx+1 AND (value->>'state')::integer IN(1,2) AND value->>'researcher'=s.researcher_address) THEN RAISE EXCEPTION 'Researcher already has a reward slot'; END IF;
  INSERT INTO public.research_bounty_award_proposals(id,request_id,user_id,submission_id,slot_index,researcher_address,content_hash,gross_atomic)
  VALUES(_id,f.request_id,_user_id,s.id,idx,s.researcher_address,s.content_hash,f.gross_slots[idx+1]);
 ELSE
  IF r.id IS NULL THEN RAISE EXCEPTION 'Proposal not found'; END IF;
  IF _action='wire' THEN
   IF r.status<>'prepared' OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500 OR _payload->>'blockhash' IS NULL OR (_payload->>'feeLamports')::bigint IS NULL OR (_payload->>'feeLamports')::bigint<0 OR (_payload->>'expiresAt')::timestamptz IS NULL OR (_payload->>'expiresAt')::timestamptz>least(now()+interval '5 minutes',f.review_until) THEN RAISE EXCEPTION 'Invalid proposal transaction'; END IF;
   IF r.unsigned_wire IS NOT NULL THEN
    IF r.unsigned_wire<>_payload->>'wire' OR r.blockhash<>_payload->>'blockhash' THEN RAISE EXCEPTION 'Transaction cannot be replaced'; END IF;
    RETURN NEXT r; RETURN;
   END IF;
   UPDATE public.research_bounty_award_proposals SET unsigned_wire=_payload->>'wire',blockhash=_payload->>'blockhash',fee_lamports=(_payload->>'feeLamports')::bigint,expires_at=(_payload->>'expiresAt')::timestamptz WHERE id=r.id;
  ELSIF _action='stage' THEN
   IF r.status='submitted' AND r.signature=_payload->>'signature' AND r.signed_wire=_payload->>'wire' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'prepared' OR r.unsigned_wire IS NULL OR r.expires_at<=now() OR now()<f.deadline OR now()>=f.review_until OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500 OR _payload->>'signature' IS NULL THEN RAISE EXCEPTION 'Review a fresh award proposal'; END IF;
   UPDATE public.research_bounty_award_proposals SET signed_wire=_payload->>'wire',signature=_payload->>'signature',status='submitted' WHERE id=r.id;
  ELSIF _action='confirm' THEN
   IF r.status='confirmed' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'submitted' OR r.signature IS DISTINCT FROM _payload->>'signature' OR (_payload->>'slot')::bigint IS NULL OR (_payload->>'slot')::bigint<0 OR (_payload->>'confirmedAt')::timestamptz IS NULL OR (_payload->>'confirmedAt')::timestamptz<f.deadline OR (_payload->>'confirmedAt')::timestamptz>=f.review_until OR (_payload->>'confirmedAt')::timestamptz<r.created_at-interval '5 minutes' OR (_payload->>'confirmedAt')::timestamptz>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Invalid finalized proposal'; END IF;
   UPDATE public.research_bounty_award_proposals SET status='confirmed',chain_slot=(_payload->>'slot')::bigint,confirmed_at=(_payload->>'confirmedAt')::timestamptz WHERE id=r.id;
  ELSIF _action='expire' THEN
   IF r.status NOT IN('prepared','submitted','expired') THEN RAISE EXCEPTION 'Confirmed proposals are immutable'; END IF;
   UPDATE public.research_bounty_award_proposals SET status='expired' WHERE id=r.id;
  ELSE RAISE EXCEPTION 'Unsupported award command'; END IF;
 END IF;
 RETURN QUERY SELECT * FROM public.research_bounty_award_proposals WHERE id=_id;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.award_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_bounties.award_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
CREATE FUNCTION public.research_bounty_award_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_award_proposals LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_bounties.award_command(_action,_user_id,_session_id,_id,_request_id,_payload)
$$;
REVOKE ALL ON FUNCTION public.research_bounty_award_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.research_bounty_award_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
