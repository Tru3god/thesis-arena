-- Step 2B.4: signed checkout records and verified evidence. No deployment or activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('thesis_commerce.purchase_intents') IS NULL THEN RAISE EXCEPTION 'Apply wallet/intents first'; END IF;
 IF to_regclass('thesis_commerce.checkout_orders') IS NOT NULL OR to_regclass('thesis_commerce.checkout_authorizations') IS NOT NULL OR to_regclass('thesis_commerce.checkout_evidence') IS NOT NULL OR to_regclass('thesis_commerce.checkout_submissions') IS NOT NULL OR to_regclass('thesis_commerce.checkout_checks') IS NOT NULL THEN RAISE EXCEPTION 'Checkout objects exist; inspect without overwriting'; END IF;
END $$;
CREATE TABLE thesis_commerce.checkout_orders (
 intent_id uuid PRIMARY KEY REFERENCES thesis_commerce.purchase_intents(id) ON DELETE RESTRICT,
 expected jsonb NOT NULL CHECK(jsonb_typeof(expected)='object'),
 order_digest text NOT NULL UNIQUE CHECK(order_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE thesis_commerce.checkout_authorizations (
 intent_id uuid NOT NULL REFERENCES thesis_commerce.checkout_orders(intent_id) ON DELETE RESTRICT,
 blockhash text NOT NULL CHECK(blockhash ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 last_valid_height bigint NOT NULL CHECK(last_valid_height>0),
 signed_transaction text NOT NULL CHECK(length(signed_transaction) BETWEEN 100 AND 5000),
 transaction_digest text NOT NULL CHECK(transaction_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(intent_id,blockhash),
 CHECK(transaction_digest=encode(sha256(decode(signed_transaction,'base64')),'hex'))
);
CREATE TABLE thesis_commerce.checkout_evidence (
 intent_id uuid PRIMARY KEY REFERENCES thesis_commerce.checkout_orders(intent_id) ON DELETE RESTRICT,
 receipt_id uuid NOT NULL UNIQUE REFERENCES thesis_commerce.escrow_receipts(id) ON DELETE RESTRICT,
 transaction_id text NOT NULL UNIQUE CHECK(transaction_id ~ '^[1-9A-HJ-NP-Za-km-z]{64,100}$'),
 canonical_evidence text NOT NULL CHECK(length(canonical_evidence) BETWEEN 100 AND 10000),
 proof_digest text NOT NULL CHECK(proof_digest=encode(sha256(convert_to(canonical_evidence,'UTF8')),'hex')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE thesis_commerce.checkout_submissions (
 intent_id uuid NOT NULL REFERENCES thesis_commerce.checkout_orders(intent_id) ON DELETE RESTRICT,
 signature text NOT NULL CHECK(signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,100}$'),
 signed_transaction text NOT NULL CHECK(length(signed_transaction) BETWEEN 100 AND 5000),
 blockhash text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(intent_id,signature), UNIQUE(signature),
 FOREIGN KEY(intent_id,blockhash) REFERENCES thesis_commerce.checkout_authorizations(intent_id,blockhash) ON DELETE RESTRICT
);
CREATE TABLE thesis_commerce.checkout_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),intent_id uuid NOT NULL REFERENCES thesis_commerce.checkout_orders(intent_id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkout_checks_intent_time ON thesis_commerce.checkout_checks(intent_id,created_at DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['checkout_orders','checkout_authorizations','checkout_evidence','checkout_submissions','checkout_checks'] LOOP
 EXECUTE format('ALTER TABLE thesis_commerce.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON thesis_commerce.%I FROM PUBLIC,anon,authenticated,service_role',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON thesis_commerce.%I FOR EACH ROW EXECUTE FUNCTION thesis_commerce.immutable_record()',t);
 END LOOP;
END $$;
CREATE FUNCTION thesis_commerce.checkout_context(_intent_id uuid,_user_id uuid,_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE result jsonb; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT jsonb_build_object('intent',to_jsonb(i)||jsonb_build_object('gross_atomic',i.gross_atomic::text),'deployment',to_jsonb(d),'asset',to_jsonb(a),'order',to_jsonb(o),'authorizations',coalesce((SELECT jsonb_agg(jsonb_build_object('blockhash',x.blockhash,'last_valid_height',x.last_valid_height,'signed_transaction',x.signed_transaction)) FROM thesis_commerce.checkout_authorizations x WHERE x.intent_id=i.id),'[]'::jsonb),'blockhashes',coalesce((SELECT jsonb_agg(x.blockhash) FROM thesis_commerce.checkout_authorizations x WHERE x.intent_id=i.id),'[]'::jsonb)) INTO result
 FROM thesis_commerce.purchase_intents i JOIN thesis_commerce.escrow_deployments d ON d.id=i.deployment_id JOIN thesis_commerce.approved_assets a ON a.id=i.asset_id LEFT JOIN thesis_commerce.checkout_orders o ON o.intent_id=i.id WHERE i.id=_intent_id AND i.buyer_id=_user_id;
 IF result IS NULL THEN RAISE EXCEPTION 'Checkout request not found'; END IF;
 RETURN result;
END $$;
CREATE FUNCTION thesis_commerce.checkout_wallet(_user_id uuid,_session_id uuid,_chain text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE result jsonb; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT jsonb_build_object('wallet',b.wallet,'verifiedAt',b.created_at,'recentProof',EXISTS(SELECT 1 FROM thesis_commerce.wallet_proofs p JOIN thesis_commerce.wallet_challenges c ON c.id=p.challenge_id WHERE p.binding_id=b.id AND c.session_id=_session_id AND p.created_at>clock_timestamp()-interval '15 minutes')) INTO result FROM thesis_commerce.wallet_bindings b WHERE b.user_id=_user_id AND b.network='solana' AND b.chain_reference=_chain;
 RETURN result;
END $$;
CREATE FUNCTION thesis_commerce.save_checkout_order(_intent_id uuid,_user_id uuid,_session_id uuid,_expected jsonb,_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE i thesis_commerce.purchase_intents; result jsonb; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT * INTO i FROM thesis_commerce.purchase_intents WHERE id=_intent_id AND buyer_id=_user_id AND session_id=_session_id FOR UPDATE;
 IF NOT FOUND OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Checkout expired; start again'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments d JOIN thesis_commerce.approved_assets a ON a.id=d.asset_id WHERE d.id=i.deployment_id AND d.ingestion_enabled AND a.enabled) THEN RAISE EXCEPTION 'Checkout is not enabled'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_entitlements WHERE buyer_id=_user_id AND version_id=i.version_id) THEN RAISE EXCEPTION 'Edition already owned'; END IF;
 IF (_expected->>'offerId',_expected->>'buyerId',_expected->>'payer',_expected->>'creator',_expected->>'grossAtomic') IS DISTINCT FROM (i.offer_id::text,i.buyer_id::text,i.payer_wallet,i.creator_wallet,i.gross_atomic::text)
 OR (_expected->>'expiresAt')::bigint IS DISTINCT FROM floor(extract(epoch FROM i.expires_at))::bigint
 OR NOT (_expected ?& ARRAY['buyerCommitment','editionCommitment','offerCommitment','orderNonce','payerSource','deployment']) THEN RAISE EXCEPTION 'Order differs from immutable intent'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments d JOIN thesis_commerce.approved_assets a ON a.id=d.asset_id WHERE d.id=i.deployment_id
 AND _expected->'deployment'->>'id'=d.id::text AND _expected->'deployment'->>'genesisHash'=d.chain_reference AND _expected->'deployment'->>'program'=d.program_address AND _expected->'deployment'->>'mint'=a.token_address) THEN RAISE EXCEPTION 'Order deployment differs'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(_expected) x WHERE x.key IN ('buyerCommitment','editionCommitment','offerCommitment','orderNonce') AND x.value !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'Invalid order commitments'; END IF;
 SELECT to_jsonb(o) INTO result FROM thesis_commerce.checkout_orders o WHERE o.intent_id=i.id;
 IF result IS NOT NULL THEN RETURN result; END IF;
 INSERT INTO thesis_commerce.checkout_orders VALUES(i.id,_expected,_digest,clock_timestamp()) RETURNING to_jsonb(checkout_orders) INTO result;
 RETURN result;
END $$;
CREATE FUNCTION thesis_commerce.save_checkout_authorization(_intent_id uuid,_user_id uuid,_session_id uuid,_blockhash text,_height bigint,_transaction text,_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE i thesis_commerce.purchase_intents; result jsonb; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT * INTO i FROM thesis_commerce.purchase_intents WHERE id=_intent_id AND buyer_id=_user_id AND session_id=_session_id FOR UPDATE;
 IF NOT FOUND OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Checkout expired; start again'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments d JOIN thesis_commerce.approved_assets a ON a.id=d.asset_id WHERE d.id=i.deployment_id AND d.ingestion_enabled AND a.enabled) THEN RAISE EXCEPTION 'Checkout is not enabled'; END IF;
 IF EXISTS(SELECT 1 FROM public.research_entitlements WHERE buyer_id=_user_id AND version_id=i.version_id) THEN RAISE EXCEPTION 'Edition already owned'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.wallet_proofs p JOIN thesis_commerce.wallet_challenges c ON c.id=p.challenge_id WHERE p.binding_id=i.buyer_binding_id AND c.session_id=_session_id AND p.created_at>clock_timestamp()-interval '15 minutes') THEN RAISE EXCEPTION 'Verify your wallet again'; END IF;
 SELECT to_jsonb(a) INTO result FROM thesis_commerce.checkout_authorizations a WHERE a.intent_id=i.id AND a.blockhash=_blockhash;
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF (SELECT count(*) FROM thesis_commerce.checkout_authorizations WHERE intent_id=i.id)>=5 THEN RAISE EXCEPTION 'Too many authorization attempts; wait for this intent to expire'; END IF;
 INSERT INTO thesis_commerce.checkout_authorizations VALUES(i.id,_blockhash,_height,_transaction,_digest,clock_timestamp()) RETURNING to_jsonb(checkout_authorizations) INTO result;
 RETURN result;
END $$;
-- Called ONLY after verifySolanaReceipt. The evidence and old accounting/access flow commit together.
CREATE FUNCTION thesis_commerce.settle_checkout(_intent_id uuid,_user_id uuid,_session_id uuid,_evidence text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE i thesis_commerce.purchase_intents; o thesis_commerce.checkout_orders; e jsonb; proof text; r uuid; existing thesis_commerce.checkout_evidence; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT * INTO i FROM thesis_commerce.purchase_intents WHERE id=_intent_id AND buyer_id=_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout request not found'; END IF;
 SELECT * INTO o FROM thesis_commerce.checkout_orders WHERE intent_id=i.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing signed order'; END IF;
 IF length(_evidence)>10000 THEN RAISE EXCEPTION 'Evidence too large'; END IF;
 e:=_evidence::jsonb; proof:=encode(sha256(convert_to(_evidence,'UTF8')),'hex');
 IF e->>'format' IS DISTINCT FROM 'THESIS_SOLANA_RECEIPT_V1' OR e->>'orderDigest' IS DISTINCT FROM o.order_digest OR e->>'grossAtomic' IS DISTINCT FROM i.gross_atomic::text
 OR e->>'genesisHash' IS DISTINCT FROM o.expected->'deployment'->>'genesisHash' OR e->>'program' IS DISTINCT FROM o.expected->'deployment'->>'program'
 OR NOT EXISTS(SELECT 1 FROM thesis_commerce.checkout_authorizations a WHERE a.intent_id=i.id AND a.blockhash=e->>'recentBlockhash') THEN RAISE EXCEPTION 'Evidence differs from signed checkout'; END IF;
 SELECT * INTO existing FROM thesis_commerce.checkout_evidence WHERE intent_id=i.id;
 IF FOUND THEN
 IF existing.canonical_evidence IS DISTINCT FROM _evidence THEN RAISE EXCEPTION 'Different evidence already recorded'; END IF; RETURN existing.receipt_id; END IF;
 r:=thesis_commerce.settle_escrow_receipt(i.deployment_id,i.offer_id,i.buyer_id,i.payer_wallet,e->>'signature',(e->>'instructionIndex')::integer,i.gross_atomic::text,e->>'receipt',(e->>'slot')||':'||(e->>'blockhash'),o.order_digest,proof);
 INSERT INTO thesis_commerce.checkout_evidence VALUES(i.id,r,e->>'signature',_evidence,proof,clock_timestamp());
 RETURN r;
END $$;
CREATE FUNCTION public.checkout_context(_intent_id uuid,_user_id uuid,_session_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.checkout_context(_intent_id,_user_id,_session_id) $$;
CREATE FUNCTION public.checkout_wallet(_user_id uuid,_session_id uuid,_chain text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.checkout_wallet(_user_id,_session_id,_chain) $$;
CREATE FUNCTION public.save_checkout_order(_intent_id uuid,_user_id uuid,_session_id uuid,_expected jsonb,_digest text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.save_checkout_order(_intent_id,_user_id,_session_id,_expected,_digest) $$;
CREATE FUNCTION public.save_checkout_authorization(_intent_id uuid,_user_id uuid,_session_id uuid,_blockhash text,_height bigint,_transaction text,_digest text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.save_checkout_authorization(_intent_id,_user_id,_session_id,_blockhash,_height,_transaction,_digest) $$;
CREATE FUNCTION public.settle_checkout(_intent_id uuid,_user_id uuid,_session_id uuid,_evidence text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.settle_checkout(_intent_id,_user_id,_session_id,_evidence) $$;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('checkout_context','checkout_wallet','save_checkout_order','save_checkout_authorization','settle_checkout') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);
 END LOOP;
END $$;
CREATE FUNCTION thesis_commerce.checkout_pending(_user_id uuid,_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE result jsonb; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) INTO result FROM (
 SELECT s.intent_id AS "intentId",s.signature FROM thesis_commerce.checkout_submissions s JOIN thesis_commerce.purchase_intents i ON i.id=s.intent_id WHERE i.buyer_id=_user_id AND NOT EXISTS(SELECT 1 FROM thesis_commerce.checkout_evidence e WHERE e.intent_id=i.id) ORDER BY s.created_at DESC LIMIT 50) x;
 RETURN result;
END $$;
CREATE FUNCTION thesis_commerce.save_checkout_submission(_intent_id uuid,_user_id uuid,_session_id uuid,_signature text,_blockhash text,_transaction text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE i thesis_commerce.purchase_intents; old thesis_commerce.checkout_submissions; BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 SELECT * INTO i FROM thesis_commerce.purchase_intents WHERE id=_intent_id AND buyer_id=_user_id AND session_id=_session_id FOR UPDATE;
 IF NOT FOUND OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Checkout expired'; END IF;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments WHERE id=i.deployment_id AND ingestion_enabled) THEN RAISE EXCEPTION 'Checkout is not enabled'; END IF;
 SELECT * INTO old FROM thesis_commerce.checkout_submissions WHERE signature=_signature;
 IF FOUND THEN IF (old.intent_id,old.signed_transaction,old.blockhash) IS DISTINCT FROM (_intent_id,_transaction,_blockhash) THEN RAISE EXCEPTION 'Submission differs'; END IF; RETURN; END IF;
 IF (SELECT count(*) FROM thesis_commerce.checkout_submissions WHERE intent_id=i.id)>=5 THEN RAISE EXCEPTION 'Too many submissions'; END IF;
 INSERT INTO thesis_commerce.checkout_submissions VALUES(i.id,_signature,_transaction,_blockhash,clock_timestamp());
END $$;
CREATE FUNCTION thesis_commerce.begin_checkout_check(_intent_id uuid,_user_id uuid,_session_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 PERFORM thesis_commerce.require_wallet_session(_user_id,_session_id);
 PERFORM 1 FROM public.profiles WHERE id=_user_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM thesis_commerce.purchase_intents WHERE id=_intent_id AND buyer_id=_user_id) THEN RAISE EXCEPTION 'Checkout not found'; END IF;
 IF (SELECT count(*) FROM thesis_commerce.checkout_checks c JOIN thesis_commerce.purchase_intents i ON i.id=c.intent_id WHERE i.buyer_id=_user_id AND c.created_at>clock_timestamp()-interval '1 minute')>=12 THEN RAISE EXCEPTION 'Too many verification requests; retry in a minute'; END IF;
 INSERT INTO thesis_commerce.checkout_checks(intent_id) VALUES(_intent_id);
END $$;
CREATE FUNCTION public.checkout_pending(_user_id uuid,_session_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.checkout_pending(_user_id,_session_id) $$;
CREATE FUNCTION public.save_checkout_submission(_intent_id uuid,_user_id uuid,_session_id uuid,_signature text,_blockhash text,_transaction text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.save_checkout_submission(_intent_id,_user_id,_session_id,_signature,_blockhash,_transaction) $$;
CREATE FUNCTION public.begin_checkout_check(_intent_id uuid,_user_id uuid,_session_id uuid) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT thesis_commerce.begin_checkout_check(_intent_id,_user_id,_session_id) $$;
REVOKE ALL ON FUNCTION thesis_commerce.checkout_pending(uuid,uuid),public.checkout_pending(uuid,uuid),thesis_commerce.save_checkout_submission(uuid,uuid,uuid,text,text,text),public.save_checkout_submission(uuid,uuid,uuid,text,text,text),thesis_commerce.begin_checkout_check(uuid,uuid,uuid),public.begin_checkout_check(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.checkout_pending(uuid,uuid),public.checkout_pending(uuid,uuid),thesis_commerce.save_checkout_submission(uuid,uuid,uuid,text,text,text),public.save_checkout_submission(uuid,uuid,uuid,text,text,text),thesis_commerce.begin_checkout_check(uuid,uuid,uuid),public.begin_checkout_check(uuid,uuid,uuid) TO service_role;
-- Atomic creator listing uses the existing ownership-checked edition and offer APIs.
CREATE FUNCTION public.create_research_listing(_version_id uuid,_offer_id uuid,_thesis_id uuid,_summary text,_content text,_description text,_amount_atomic text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN
 PERFORM public.create_research_version(_version_id,_thesis_id,_summary,_content,'{}');
 RETURN public.create_research_offer(_offer_id,_version_id,_description,'solana-usdc',_amount_atomic);
END $$;
REVOKE ALL ON FUNCTION public.create_research_listing(uuid,uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_research_listing(uuid,uuid,uuid,text,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
