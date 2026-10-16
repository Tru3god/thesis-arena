-- Additive, owner-only deposit outbox. Existing funding terms and all gates are preserved.
BEGIN;
CREATE TABLE public.research_bounty_funding_transactions (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES public.research_bounty_funding(request_id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN('prepared','submitted','confirmed','expired')),
 unsigned_wire text, signed_wire text, signature text UNIQUE CHECK(signature IS NULL OR signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 blockhash text, fee_lamports bigint CHECK(fee_lamports IS NULL OR fee_lamports>=0),
 rent_lamports bigint CHECK(rent_lamports IS NULL OR rent_lamports>=0),
 expires_at timestamptz, confirmed_at timestamptz, chain_slot bigint,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((unsigned_wire IS NULL AND blockhash IS NULL AND fee_lamports IS NULL AND rent_lamports IS NULL AND expires_at IS NULL) OR (unsigned_wire IS NOT NULL AND blockhash IS NOT NULL AND fee_lamports IS NOT NULL AND rent_lamports IS NOT NULL AND expires_at IS NOT NULL)),
 CHECK(status NOT IN('submitted','confirmed') OR (signed_wire IS NOT NULL AND signature IS NOT NULL)),
 CHECK(status<>'confirmed' OR (confirmed_at IS NOT NULL AND chain_slot IS NOT NULL AND chain_slot>=0))
);
CREATE UNIQUE INDEX research_funding_one_pending ON public.research_bounty_funding_transactions(request_id) WHERE status IN('prepared','submitted');
CREATE INDEX research_funding_host_history ON public.research_bounty_funding_transactions(user_id,request_id,created_at DESC,id);
ALTER TABLE public.research_bounty_funding_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_bounty_funding_transactions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.research_bounty_funding_transactions TO authenticated;
CREATE POLICY research_funding_transaction_owner ON public.research_bounty_funding_transactions FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
CREATE FUNCTION thesis_bounties.funding_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_funding_transactions LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f public.research_bounty_funding; r public.research_bounty_funding_transactions;
BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 PERFORM 1 FROM thesis_bounties.deployment WHERE singleton AND enabled AND network='solana-devnet' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Devnet funding is disabled'; END IF;
 SELECT * INTO STRICT f FROM public.research_bounty_funding WHERE request_id=_request_id AND user_id=_user_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.user_embedded_wallets WHERE user_id=_user_id AND chain_type='solana' AND status='ready' AND address=f.host_address) THEN RAISE EXCEPTION 'Original host wallet required'; END IF;
 SELECT * INTO r FROM public.research_bounty_funding_transactions WHERE id=_id FOR UPDATE;
 IF FOUND AND (r.request_id<>_request_id OR r.user_id<>_user_id) THEN RAISE EXCEPTION 'Funding attempt ownership cannot change'; END IF;
 IF _action='prepare' THEN
  IF r.id IS NOT NULL THEN RETURN NEXT r; RETURN; END IF;
  IF f.funded_at IS NOT NULL OR now()>=f.deadline THEN RAISE EXCEPTION 'Bounty cannot be funded again'; END IF;
  INSERT INTO public.research_bounty_funding_transactions(id,request_id,user_id) VALUES(_id,f.request_id,_user_id);
 ELSE
  IF r.id IS NULL THEN RAISE EXCEPTION 'Funding attempt not found'; END IF;
  IF _action='wire' THEN
   IF r.status<>'prepared' OR f.funded_at IS NOT NULL OR now()>=f.deadline
    OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500
    OR _payload->>'blockhash' IS NULL OR (_payload->>'feeLamports')::bigint IS NULL OR (_payload->>'feeLamports')::bigint<0
    OR (_payload->>'rentLamports')::bigint IS NULL OR (_payload->>'rentLamports')::bigint<0
    OR (_payload->>'expiresAt')::timestamptz IS NULL OR (_payload->>'expiresAt')::timestamptz<=now()
    OR (_payload->>'expiresAt')::timestamptz>least(now()+interval '5 minutes',f.deadline) THEN RAISE EXCEPTION 'Invalid funding transaction'; END IF;
   IF r.unsigned_wire IS NOT NULL THEN
    IF r.unsigned_wire<>_payload->>'wire' OR r.blockhash<>_payload->>'blockhash' THEN RAISE EXCEPTION 'Transaction cannot be replaced'; END IF;
    RETURN NEXT r; RETURN;
   END IF;
   UPDATE public.research_bounty_funding_transactions SET unsigned_wire=_payload->>'wire',blockhash=_payload->>'blockhash',fee_lamports=(_payload->>'feeLamports')::bigint,rent_lamports=(_payload->>'rentLamports')::bigint,expires_at=(_payload->>'expiresAt')::timestamptz WHERE id=r.id;
  ELSIF _action='stage' THEN
   IF r.status='submitted' AND r.signature=_payload->>'signature' AND r.signed_wire=_payload->>'wire' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'prepared' OR f.funded_at IS NOT NULL OR r.unsigned_wire IS NULL OR r.expires_at<=now() OR now()>=f.deadline
    OR _payload->>'wire' IS NULL OR length(_payload->>'wire') NOT BETWEEN 1 AND 2500 OR _payload->>'signature' IS NULL THEN RAISE EXCEPTION 'Review a fresh funding transaction'; END IF;
   UPDATE public.research_bounty_funding_transactions SET signed_wire=_payload->>'wire',signature=_payload->>'signature',status='submitted' WHERE id=r.id;
  ELSIF _action='confirm' THEN
   IF r.status='confirmed' THEN RETURN NEXT r; RETURN; END IF;
   IF r.status<>'submitted' OR f.funding_signature IS NULL OR r.signature IS DISTINCT FROM f.funding_signature
    OR r.signature IS DISTINCT FROM _payload->>'signature' OR f.funded_at IS DISTINCT FROM (_payload->>'confirmedAt')::timestamptz
    OR f.chain_slot IS DISTINCT FROM (_payload->>'slot')::bigint THEN RAISE EXCEPTION 'Finalized funding receipt required'; END IF;
   UPDATE public.research_bounty_funding_transactions SET status='confirmed',chain_slot=f.chain_slot,confirmed_at=f.funded_at WHERE id=r.id;
  ELSIF _action='expire' THEN
   IF r.status NOT IN('prepared','submitted','expired') OR f.funded_at IS NOT NULL THEN RAISE EXCEPTION 'Confirmed funding is immutable'; END IF;
   UPDATE public.research_bounty_funding_transactions SET status='expired' WHERE id=r.id;
  ELSE RAISE EXCEPTION 'Unsupported funding command'; END IF;
 END IF;
 RETURN QUERY SELECT * FROM public.research_bounty_funding_transactions WHERE id=_id;
END $$;
REVOKE ALL ON FUNCTION thesis_bounties.funding_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION thesis_bounties.funding_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
CREATE FUNCTION public.research_bounty_funding_command(_action text,_user_id uuid,_session_id uuid,_id uuid,_request_id uuid,_payload jsonb)
RETURNS SETOF public.research_bounty_funding_transactions LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_bounties.funding_command(_action,_user_id,_session_id,_id,_request_id,_payload)
$$;
REVOKE ALL ON FUNCTION public.research_bounty_funding_command(text,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.research_bounty_funding_command(text,uuid,uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
