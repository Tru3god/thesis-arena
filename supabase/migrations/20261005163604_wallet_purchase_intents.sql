-- Step 2B.3: private wallet proofs and immutable purchase intents. No payment activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('thesis_commerce.escrow_deployments') IS NULL OR to_regclass('auth.sessions') IS NULL THEN
 RAISE EXCEPTION 'Apply escrow foundation and verify Supabase Auth sessions first'; END IF;
 IF to_regclass('thesis_commerce.wallet_challenges') IS NOT NULL OR to_regclass('thesis_commerce.wallet_bindings') IS NOT NULL
 OR to_regclass('thesis_commerce.wallet_proofs') IS NOT NULL OR to_regclass('thesis_commerce.purchase_intents') IS NOT NULL THEN
 RAISE EXCEPTION 'Wallet/intent objects already exist; inspect without overwriting'; END IF;
END $$;
CREATE TABLE thesis_commerce.wallet_challenges (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL, network text NOT NULL CHECK(network='solana'),
 chain_reference text NOT NULL CHECK(length(chain_reference) BETWEEN 32 AND 44),
 origin text NOT NULL CHECK(origin ~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?$'),
 wallet text NOT NULL CHECK(wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 nonce text NOT NULL UNIQUE CHECK(nonce ~ '^[a-f0-9]{64}$'), message text NOT NULL CHECK(length(message) BETWEEN 200 AND 1500),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 CHECK(expires_at=created_at+interval '5 minutes')
);
CREATE INDEX wallet_challenges_owner_time ON thesis_commerce.wallet_challenges(user_id,created_at DESC);
CREATE TABLE thesis_commerce.wallet_bindings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 network text NOT NULL CHECK(network='solana'), chain_reference text NOT NULL,
 wallet text NOT NULL CHECK(wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,network,chain_reference), UNIQUE(network,chain_reference,wallet)
);
CREATE TABLE thesis_commerce.wallet_proofs (
 challenge_id uuid PRIMARY KEY REFERENCES thesis_commerce.wallet_challenges(id) ON DELETE RESTRICT,
 binding_id uuid NOT NULL REFERENCES thesis_commerce.wallet_bindings(id) ON DELETE RESTRICT,
 signature_digest text NOT NULL CHECK(signature_digest ~ '^[a-f0-9]{64}$'), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_proofs_binding_time ON thesis_commerce.wallet_proofs(binding_id,created_at DESC);
CREATE TABLE thesis_commerce.purchase_intents (
 id uuid PRIMARY KEY, buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL, offer_id uuid NOT NULL REFERENCES public.research_offers(id) ON DELETE RESTRICT,
 version_id uuid NOT NULL REFERENCES public.research_versions(id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 asset_id text NOT NULL REFERENCES thesis_commerce.approved_assets(id) ON DELETE RESTRICT,
 buyer_binding_id uuid NOT NULL REFERENCES thesis_commerce.wallet_bindings(id) ON DELETE RESTRICT,
 creator_binding_id uuid NOT NULL REFERENCES thesis_commerce.wallet_bindings(id) ON DELETE RESTRICT,
 deployment_id uuid NOT NULL REFERENCES thesis_commerce.escrow_deployments(id) ON DELETE RESTRICT,
 payer_wallet text NOT NULL, creator_wallet text NOT NULL,
 gross_atomic numeric(16,0) NOT NULL CHECK(gross_atomic BETWEEN 1 AND 9007199254740991),
 platform_fee_bps integer NOT NULL CHECK(platform_fee_bps=1000),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 CHECK(buyer_id<>creator_id AND payer_wallet<>creator_wallet), CHECK(expires_at=created_at+interval '10 minutes')
);
CREATE INDEX purchase_intents_buyer_edition ON thesis_commerce.purchase_intents(buyer_id,version_id,created_at DESC);
CREATE INDEX purchase_intents_version ON thesis_commerce.purchase_intents(version_id);
CREATE INDEX purchase_intents_offer ON thesis_commerce.purchase_intents(offer_id);
CREATE INDEX purchase_intents_creator ON thesis_commerce.purchase_intents(creator_id);
CREATE INDEX purchase_intents_asset ON thesis_commerce.purchase_intents(asset_id);
CREATE INDEX purchase_intents_buyer_binding ON thesis_commerce.purchase_intents(buyer_binding_id);
CREATE INDEX purchase_intents_creator_binding ON thesis_commerce.purchase_intents(creator_binding_id);
CREATE INDEX purchase_intents_deployment ON thesis_commerce.purchase_intents(deployment_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['wallet_challenges','wallet_bindings','wallet_proofs','purchase_intents'] LOOP
 EXECUTE format('ALTER TABLE thesis_commerce.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON thesis_commerce.%I FROM PUBLIC,anon,authenticated,service_role',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON thesis_commerce.%I FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record()',t);
 END LOOP;
END $$;

-- Supplied identities must come from verified server auth, never browser fields.
CREATE FUNCTION thesis_commerce.require_wallet_session(_user_id uuid,_session_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF current_setting('role',true)<>'service_role' THEN RAISE EXCEPTION 'Backend only'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions s JOIN public.profiles p ON p.id=s.user_id WHERE s.id=_session_id AND s.user_id=_user_id) THEN
 RAISE EXCEPTION 'Your session ended; sign in again'; END IF;
END $$;
CREATE FUNCTION thesis_commerce.begin_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid,_chain text,_origin text,_wallet text,_nonce text)
RETURNS SETOF thesis_commerce.wallet_challenges LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ts timestamptz := date_trunc('second',clock_timestamp()); msg text;
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 PERFORM 1 FROM public.profiles WHERE id=_user_id FOR UPDATE;
 IF (SELECT count(*) FROM thesis_commerce.wallet_challenges WHERE user_id=_user_id AND created_at>ts-interval '15 minutes')>=5 THEN
 RAISE EXCEPTION 'Too many wallet requests; try again in fifteen minutes'; END IF;
 msg := replace(_origin,'https://','')||' requests verification of your THESIS account wallet.'||E'\nWallet: '||_wallet||E'\nNetwork: solana:'||_chain
 ||E'\nURI: '||_origin||E'\nVersion: 1\nChallenge ID: '||_id||E'\nNonce: '||_nonce||E'\nIssued At: '||to_char(ts AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
 ||E'\nExpiration Time: '||to_char((ts+interval '5 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
 ||E'\nThis signature proves wallet ownership only. It does not authorize payments or withdrawals.';
 RETURN QUERY INSERT INTO thesis_commerce.wallet_challenges VALUES(_id,_user_id,_session_id,'solana',_chain,_origin,_wallet,_nonce,msg,ts,ts+interval '5 minutes') RETURNING *;
END $$;
CREATE FUNCTION thesis_commerce.read_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid)
RETURNS SETOF thesis_commerce.wallet_challenges LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 RETURN QUERY SELECT c.* FROM thesis_commerce.wallet_challenges c WHERE c.id=_id AND c.user_id=_user_id AND c.session_id=_session_id
 AND c.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM thesis_commerce.wallet_proofs p WHERE p.challenge_id=c.id);
END $$;
-- Only call after the backend verifies Ed25519 over the stored exact message.
CREATE FUNCTION thesis_commerce.confirm_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid,_signature_digest text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c thesis_commerce.wallet_challenges; b thesis_commerce.wallet_bindings;
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 PERFORM 1 FROM public.profiles WHERE id=_user_id FOR UPDATE;
 SELECT * INTO c FROM thesis_commerce.wallet_challenges WHERE id=_id AND user_id=_user_id AND session_id=_session_id FOR UPDATE;
 IF NOT FOUND OR c.expires_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM thesis_commerce.wallet_proofs WHERE challenge_id=_id) THEN
 RAISE EXCEPTION 'Wallet challenge expired or already used'; END IF;
 SELECT * INTO b FROM thesis_commerce.wallet_bindings WHERE user_id=_user_id AND network='solana' AND chain_reference=c.chain_reference;
 IF FOUND AND b.wallet<>c.wallet THEN RAISE EXCEPTION 'Wallet replacement requires a separate reviewed recovery flow'; END IF;
 IF b.id IS NULL THEN
 INSERT INTO thesis_commerce.wallet_bindings(user_id,network,chain_reference,wallet) VALUES(_user_id,'solana',c.chain_reference,c.wallet) RETURNING * INTO b;
 END IF;
 INSERT INTO thesis_commerce.wallet_proofs VALUES(c.id,b.id,_signature_digest,clock_timestamp());
 RETURN b.id;
END $$;
CREATE FUNCTION thesis_commerce.create_purchase_intent(_id uuid,_user_id uuid,_session_id uuid,_offer_id uuid,_deployment_id uuid)
RETURNS SETOF thesis_commerce.purchase_intents LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.research_offers; d thesis_commerce.escrow_deployments; buyer thesis_commerce.wallet_bindings; creator thesis_commerce.wallet_bindings; existing thesis_commerce.purchase_intents; ts timestamptz:=clock_timestamp();
BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 PERFORM 1 FROM public.profiles WHERE id=_user_id FOR UPDATE;
 SELECT * INTO existing FROM thesis_commerce.purchase_intents WHERE id=_id;
 IF FOUND THEN
 IF (existing.buyer_id,existing.session_id,existing.offer_id,existing.deployment_id) IS DISTINCT FROM (_user_id,_session_id,_offer_id,_deployment_id) THEN RAISE EXCEPTION 'Request ID already used'; END IF;
 IF existing.expires_at<=ts THEN RAISE EXCEPTION 'Purchase intent expired; start a new request'; END IF;
 RETURN NEXT existing; RETURN; END IF;
 SELECT * INTO o FROM public.research_offers WHERE id=_offer_id;
 IF NOT FOUND OR o.creator_id=_user_id THEN RAISE EXCEPTION 'Choose another creator''s available research offer'; END IF;
 SELECT * INTO d FROM thesis_commerce.escrow_deployments WHERE id=_deployment_id AND network='solana';
 IF NOT FOUND OR d.asset_id<>o.asset_id THEN RAISE EXCEPTION 'Matching Solana deployment is not configured'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.approved_assets a WHERE a.id=o.asset_id AND a.network='solana' AND a.decimals=6 AND a.enabled) THEN RAISE EXCEPTION 'Payment asset is unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_entitlements WHERE buyer_id=_user_id AND version_id=o.version_id) THEN RAISE EXCEPTION 'You already have this edition'; END IF;
 SELECT * INTO buyer FROM thesis_commerce.wallet_bindings WHERE user_id=_user_id AND network='solana' AND chain_reference=d.chain_reference;
 SELECT * INTO creator FROM thesis_commerce.wallet_bindings WHERE user_id=o.creator_id AND network='solana' AND chain_reference=d.chain_reference;
 IF buyer.id IS NULL OR creator.id IS NULL THEN RAISE EXCEPTION 'Buyer and creator must verify wallets on this network'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.wallet_proofs p JOIN thesis_commerce.wallet_challenges c ON c.id=p.challenge_id
 WHERE p.binding_id=buyer.id AND c.session_id=_session_id AND p.created_at>ts-interval '15 minutes') THEN RAISE EXCEPTION 'Verify your wallet again before checkout'; END IF;
 SELECT * INTO existing FROM thesis_commerce.purchase_intents WHERE buyer_id=_user_id AND version_id=o.version_id AND expires_at>ts ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RAISE EXCEPTION 'An active intent already exists for this edition'; END IF;
 IF (SELECT count(*) FROM thesis_commerce.purchase_intents WHERE buyer_id=_user_id AND created_at>ts-interval '15 minutes')>=10 THEN RAISE EXCEPTION 'Too many checkout requests; try later'; END IF;
 RETURN QUERY INSERT INTO thesis_commerce.purchase_intents VALUES(_id,_user_id,_session_id,o.id,o.version_id,o.creator_id,o.asset_id,buyer.id,creator.id,d.id,buyer.wallet,creator.wallet,o.amount_atomic,o.platform_fee_bps,ts,ts+interval '10 minutes') RETURNING *;
END $$;
-- Exposed wrappers are invokers; only service_role receives EXECUTE. No direct table grants.
CREATE FUNCTION public.begin_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid,_chain text,_origin text,_wallet text,_nonce text)
RETURNS SETOF thesis_commerce.wallet_challenges LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.begin_wallet_challenge(_id,_user_id,_session_id,_chain,_origin,_wallet,_nonce) $$;
CREATE FUNCTION public.read_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid) RETURNS SETOF thesis_commerce.wallet_challenges LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.read_wallet_challenge(_id,_user_id,_session_id) $$;
CREATE FUNCTION public.confirm_wallet_challenge(_id uuid,_user_id uuid,_session_id uuid,_signature_digest text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.confirm_wallet_challenge(_id,_user_id,_session_id,_signature_digest) $$;
CREATE FUNCTION public.create_purchase_intent(_id uuid,_user_id uuid,_session_id uuid,_offer_id uuid,_deployment_id uuid) RETURNS SETOF thesis_commerce.purchase_intents LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM thesis_commerce.create_purchase_intent(_id,_user_id,_session_id,_offer_id,_deployment_id) $$;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature,n.nspname,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('require_wallet_session','begin_wallet_challenge','read_wallet_challenge','confirm_wallet_challenge','create_purchase_intent') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
 IF f.proname<>'require_wallet_session' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature); END IF;
 END LOOP;
END $$;
COMMIT;
