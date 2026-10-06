-- Wallet infrastructure only. Applied commerce/escrow tables and all existing data remain intact.
BEGIN;
CREATE TABLE public.user_embedded_wallets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 privy_user_id text NOT NULL CHECK(length(privy_user_id) BETWEEN 1 AND 200),
 wallet_id text CHECK(wallet_id IS NULL OR length(wallet_id) BETWEEN 1 AND 200),
 chain_type text NOT NULL CHECK(chain_type IN ('ethereum','solana')),
 address text NOT NULL,
 supported_networks text[] NOT NULL,
 status text NOT NULL DEFAULT 'ready' CHECK(status='ready'),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,chain_type), UNIQUE(chain_type,address), UNIQUE(wallet_id),
 CHECK((chain_type='ethereum' AND address ~ '^0x[0-9a-f]{40}$' AND supported_networks=ARRAY['ethereum','base','bnb','polygon']) OR
 (chain_type='solana' AND address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' AND supported_networks=ARRAY['solana']))
);
ALTER TABLE public.user_embedded_wallets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_embedded_wallets FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.user_embedded_wallets TO authenticated;
GRANT SELECT,INSERT ON public.user_embedded_wallets TO service_role;
CREATE POLICY wallet_metadata_owner_read ON public.user_embedded_wallets FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
-- No user writes: provider metadata must first be verified by the backend.
CREATE FUNCTION public.record_embedded_wallet_metadata(_user_id uuid,_session_id uuid,_privy_user_id text,_wallet_id text,_chain_type text,_address text)
RETURNS SETOF public.user_embedded_wallets LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.user_embedded_wallets; addr text; nets text[];
BEGIN
 IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=_session_id AND user_id=_user_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 IF _chain_type NOT IN ('ethereum','solana') OR _chain_type IS NULL THEN RAISE EXCEPTION 'Unsupported wallet'; END IF;
 addr:=CASE WHEN _chain_type='ethereum' THEN lower(_address) ELSE _address END;
 nets:=CASE WHEN _chain_type='ethereum' THEN ARRAY['ethereum','base','bnb','polygon'] ELSE ARRAY['solana'] END;
 INSERT INTO public.user_embedded_wallets(user_id,privy_user_id,wallet_id,chain_type,address,supported_networks)
 VALUES(_user_id,_privy_user_id,_wallet_id,_chain_type,addr,nets) ON CONFLICT(user_id,chain_type) DO NOTHING;
 SELECT * INTO STRICT existing FROM public.user_embedded_wallets WHERE user_id=_user_id AND chain_type=_chain_type;
 IF existing.address IS DISTINCT FROM addr OR existing.privy_user_id IS DISTINCT FROM _privy_user_id OR existing.wallet_id IS DISTINCT FROM _wallet_id THEN
 RAISE EXCEPTION 'Wallet association cannot be replaced'; END IF;
 RETURN NEXT existing;
END $$;
REVOKE ALL ON FUNCTION public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text) TO service_role;
CREATE FUNCTION public.read_embedded_wallet_metadata() RETURNS SETOF public.user_embedded_wallets
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
BEGIN
 IF uid IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid AND user_id=uid AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active session required'; END IF;
 RETURN QUERY SELECT * FROM public.user_embedded_wallets WHERE user_id=uid;
END $$;
REVOKE ALL ON FUNCTION public.read_embedded_wallet_metadata() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_embedded_wallet_metadata() TO authenticated;
COMMIT;
