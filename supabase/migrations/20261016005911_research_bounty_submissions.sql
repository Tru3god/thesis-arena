-- Devnet research delivery only; no new funding, payouts or commerce changes.
BEGIN;
ALTER TABLE thesis_bounties.deployment ADD COLUMN submissions_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE thesis_bounties.reviewers (
 request_id uuid NOT NULL REFERENCES public.research_bounty_funding(request_id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 PRIMARY KEY(request_id,user_id)
);
ALTER TABLE thesis_bounties.reviewers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_bounties.reviewers FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.research_bounty_submissions (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES public.research_bounty_funding(request_id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 researcher_address text NOT NULL CHECK(researcher_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160),
 content text NOT NULL CHECK(length(btrim(content)) BETWEEN 1 AND 20000),
 evidence_url text CHECK(evidence_url IS NULL OR (length(evidence_url)<=2000 AND evidence_url ~ '^https://')),
 manifest text NOT NULL,
 content_hash text NOT NULL CHECK(content_hash ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN('prepared','submitted','confirmed','expired')),
 unsigned_wire text,
 blockhash text,
 expires_at timestamptz,
 fee_lamports bigint CHECK(fee_lamports IS NULL OR fee_lamports>=0),
 rent_lamports bigint CHECK(rent_lamports IS NULL OR rent_lamports>=0),
 signed_wire text,
 signature text UNIQUE CHECK(signature IS NULL OR signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 chain_slot bigint,
 confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((unsigned_wire IS NULL AND blockhash IS NULL AND expires_at IS NULL) OR (unsigned_wire IS NOT NULL AND blockhash IS NOT NULL AND expires_at IS NOT NULL)),
 CHECK(status NOT IN('submitted','confirmed') OR (signed_wire IS NOT NULL AND signature IS NOT NULL)),
 CHECK(status<>'confirmed' OR (chain_slot IS NOT NULL AND chain_slot>=0 AND confirmed_at IS NOT NULL))
);
CREATE UNIQUE INDEX research_submission_active_hash ON public.research_bounty_submissions(request_id,user_id,content_hash) WHERE status<>'expired';
CREATE UNIQUE INDEX research_submission_one_pending ON public.research_bounty_submissions(request_id,user_id) WHERE status IN('prepared','submitted');
CREATE INDEX research_submission_owner_recent ON public.research_bounty_submissions(user_id,created_at DESC,id);
CREATE INDEX research_submission_request_recent ON public.research_bounty_submissions(request_id,confirmed_at DESC,id) WHERE status='confirmed';
ALTER TABLE public.research_bounty_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_bounty_submissions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.research_bounty_submissions TO anon,authenticated;
CREATE FUNCTION thesis_bounties.can_read_submission(_request uuid,_author uuid,_status text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (auth.uid() IS NOT NULL AND auth.uid()=_author) OR (_status='confirmed' AND EXISTS(
 SELECT 1 FROM public.research_bounty_funding f WHERE f.request_id=_request AND f.funded_at IS NOT NULL AND (
 (f.manifest::jsonb->>'visibility')='public' OR f.user_id=auth.uid() OR EXISTS(
 SELECT 1 FROM thesis_bounties.reviewers r WHERE r.request_id=_request AND r.user_id=auth.uid()))))
$$;
REVOKE ALL ON FUNCTION thesis_bounties.can_read_submission(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION thesis_bounties.can_read_submission(uuid,uuid,text) TO anon,authenticated;
CREATE POLICY research_submission_read ON public.research_bounty_submissions FOR SELECT TO anon,authenticated
 USING(thesis_bounties.can_read_submission(request_id,user_id,status));

CREATE FUNCTION thesis_bounties.submission_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_submissions LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f public.research_bounty_funding; r public.research_bounty_submissions; wallet text; doc text; title text; body text; url text;
BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 PERFORM 1 FROM thesis_bounties.deployment WHERE singleton AND submissions_enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Research submissions are disabled'; END IF;
 SELECT * INTO STRICT f FROM public.research_bounty_funding WHERE request_id=_request_id AND funded_at IS NOT NULL FOR UPDATE;
 SELECT address INTO STRICT wallet FROM public.user_embedded_wallets WHERE user_id=_user_id AND chain_type='solana' AND status='ready';
 IF f.user_id=_user_id OR wallet IN(f.host_address,f.reviewer_address,f.gateway_address,f.treasury_address) THEN RAISE EXCEPTION 'An independent researcher is required'; END IF;
 SELECT * INTO r FROM public.research_bounty_submissions WHERE id=_id FOR UPDATE;
 IF FOUND AND (r.request_id<>_request_id OR r.user_id<>_user_id OR r.researcher_address<>wallet) THEN RAISE EXCEPTION 'Submission ownership cannot change'; END IF;
 IF _action='prepare' THEN
  title:=btrim(_payload->>'title'); body:=btrim(_payload->>'content'); url:=nullif(_payload->>'evidenceUrl','');
  IF title IS NULL OR body IS NULL THEN RAISE EXCEPTION 'Research content required'; END IF;
  doc:=jsonb_build_object('version',1,'purpose','thesis-bounty-submission','requestId',_request_id,'userId',_user_id,
   'researcher',wallet,'termsHash',f.terms_hash,'title',title,'content',body,'evidenceUrl',url)::text;
  IF r.id IS NOT NULL THEN
   IF r.manifest<>doc THEN RAISE EXCEPTION 'Submission content cannot change; prepare a new version'; END IF;
   RETURN NEXT r; RETURN;
  END IF;
  IF now()>=f.deadline OR (f.chain_state->>'cancelled')::boolean OR (f.chain_state->>'disputed')::boolean THEN RAISE EXCEPTION 'Submissions are closed'; END IF;
  INSERT INTO public.research_bounty_submissions(id,request_id,user_id,researcher_address,title,content,evidence_url,manifest,content_hash)
   VALUES(_id,_request_id,_user_id,wallet,title,body,url,doc,encode(sha256(convert_to(doc,'UTF8')),'hex'));
 ELSE
  IF r.id IS NULL THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF _action='wire' THEN
   IF r.status<>'prepared' OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500 OR _payload->>'blockhash' IS NULL
   OR (_payload->>'feeLamports')::bigint IS NULL OR (_payload->>'feeLamports')::bigint<0 OR (_payload->>'rentLamports')::bigint IS NULL OR (_payload->>'rentLamports')::bigint<0 OR (_payload->>'expiresAt')::timestamptz IS NULL OR (_payload->>'expiresAt')::timestamptz>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Invalid transaction preparation'; END IF;
   IF r.unsigned_wire IS NOT NULL AND (r.unsigned_wire<>_payload->>'wire' OR r.blockhash<>_payload->>'blockhash') THEN RAISE EXCEPTION 'Transaction cannot be replaced'; END IF;
   IF r.unsigned_wire IS NOT NULL THEN RETURN NEXT r; RETURN; END IF;
   UPDATE public.research_bounty_submissions SET fee_lamports=(_payload->>'feeLamports')::bigint,rent_lamports=(_payload->>'rentLamports')::bigint,unsigned_wire=_payload->>'wire',blockhash=_payload->>'blockhash',expires_at=(_payload->>'expiresAt')::timestamptz WHERE id=r.id;
  ELSIF _action='stage' THEN
   IF r.status='submitted' AND r.signature=_payload->>'signature' AND r.signed_wire=_payload->>'wire' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'prepared' OR r.unsigned_wire IS NULL OR r.expires_at<=now() OR now()>=f.deadline OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500 OR _payload->>'signature' IS NULL THEN RAISE EXCEPTION 'Review a fresh submission transaction'; END IF;
   UPDATE public.research_bounty_submissions SET signed_wire=_payload->>'wire',signature=_payload->>'signature',status='submitted' WHERE id=r.id;
  ELSIF _action='confirm' THEN
   IF r.status='confirmed' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'submitted' OR r.signature IS DISTINCT FROM _payload->>'signature' OR (_payload->>'slot')::bigint IS NULL OR (_payload->>'slot')::bigint<0
   OR (_payload->>'confirmedAt')::timestamptz IS NULL OR (_payload->>'confirmedAt')::timestamptz>=f.deadline OR (_payload->>'confirmedAt')::timestamptz<r.created_at-interval '5 minutes'
   OR (_payload->>'confirmedAt')::timestamptz>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Invalid finalized submission'; END IF;
   UPDATE public.research_bounty_submissions SET status='confirmed',signature=_payload->>'signature',chain_slot=(_payload->>'slot')::bigint,confirmed_at=(_payload->>'confirmedAt')::timestamptz WHERE id=r.id;
  ELSIF _action='expire' THEN
   IF r.status NOT IN('prepared','submitted','expired') THEN RAISE EXCEPTION 'Confirmed research cannot expire'; END IF;
   UPDATE public.research_bounty_submissions SET status='expired' WHERE id=r.id;
  ELSE RAISE EXCEPTION 'Unsupported submission command'; END IF;
 END IF;
 RETURN QUERY SELECT * FROM public.research_bounty_submissions WHERE id=_id;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.submission_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_bounties.submission_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
CREATE FUNCTION public.research_bounty_submission_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_submissions LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_bounties.submission_command(_action,_user_id,_session_id,_id,_request_id,_payload)
$$;
REVOKE ALL ON FUNCTION public.research_bounty_submission_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.research_bounty_submission_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
