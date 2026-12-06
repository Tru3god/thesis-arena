-- Publication snapshots are atomic with the publication. No chain transaction is automatic.
-- Preserve the existing devnet table and all its receipts without rewriting or relabelling them.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.thesis_publication_proofs (
 thesis_id uuid PRIMARY KEY REFERENCES public.theses(id) ON DELETE RESTRICT,
 author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 signer text CHECK(signer ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 cluster text NOT NULL DEFAULT 'mainnet' CHECK(cluster='mainnet'),
 schema_version integer NOT NULL DEFAULT 1 CHECK(schema_version=1),
 snapshot_text text NOT NULL CHECK(octet_length(snapshot_text) BETWEEN 1 AND 100000),
 content_hash text NOT NULL CHECK(content_hash=encode(sha256(convert_to(snapshot_text,'UTF8')),'hex')),
 prepared_at timestamptz NOT NULL DEFAULT now(),
 signature text UNIQUE CHECK(signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 finalized_slot bigint CHECK(finalized_slot>0), block_time timestamptz, verified_at timestamptz,
 CHECK((signature IS NULL AND finalized_slot IS NULL AND block_time IS NULL AND verified_at IS NULL)
 OR (signer IS NOT NULL AND signature IS NOT NULL AND finalized_slot IS NOT NULL AND block_time IS NOT NULL AND verified_at IS NOT NULL))
);
ALTER TABLE public.thesis_publication_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_publication_proofs FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION thesis_private.publication_snapshot(t public.theses) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc jsonb; body text; images text[];
BEGIN
 doc:=thesis_private.devnet_anchor_snapshot(t)::jsonb;
 IF t.access_type<>'free' THEN
  SELECT c.content,c.image_paths INTO body,images FROM thesis_commerce.version_content c WHERE c.version_id=t.protected_version_id;
  IF body IS NULL THEN RAISE EXCEPTION 'Protected original unavailable for fingerprinting'; END IF;
  doc:=doc||jsonb_build_object('protectedOriginal',body,'protectedImages',images,'accessType',t.access_type);
 END IF;
 RETURN doc::text;
END $$;
REVOKE ALL ON FUNCTION thesis_private.publication_snapshot(public.theses) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION thesis_private.freeze_publication_proof() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; doc text;
BEGIN
 SELECT * INTO STRICT t FROM public.theses WHERE id=NEW.id;
 IF t.is_demo OR t.status NOT IN ('published','resolved') THEN RETURN NULL; END IF;
 doc:=thesis_private.publication_snapshot(t);
 INSERT INTO public.thesis_publication_proofs(thesis_id,author_id,snapshot_text,content_hash)
 VALUES(t.id,t.author_id,doc,encode(sha256(convert_to(doc,'UTF8')),'hex'));
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION thesis_private.freeze_publication_proof() FROM PUBLIC,anon,authenticated,service_role;
-- Deferred so protected version contents are present in the same publication transaction.
CREATE CONSTRAINT TRIGGER freeze_publication_proof AFTER INSERT ON public.theses
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION thesis_private.freeze_publication_proof();

CREATE FUNCTION thesis_private.guard_publication_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Original proof records cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-ARRAY['signer','signature','finalized_slot','block_time','verified_at'])
 IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['signer','signature','finalized_slot','block_time','verified_at'])
 OR OLD.signature IS NOT NULL OR (OLD.signer IS NOT NULL AND NEW.signer IS DISTINCT FROM OLD.signer)
 THEN RAISE EXCEPTION 'Original proof and finalized receipt are immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.guard_publication_proof() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER publication_proof_immutable BEFORE UPDATE OR DELETE ON public.thesis_publication_proofs
FOR EACH ROW EXECUTE FUNCTION thesis_private.guard_publication_proof();

CREATE FUNCTION public.read_thesis_proof(_thesis_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 SELECT to_jsonb(a)||jsonb_build_object('original_matches',a.snapshot_text=thesis_private.publication_snapshot(t))
 INTO result FROM public.thesis_publication_proofs a JOIN public.theses t ON t.id=a.thesis_id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')
 AND (t.access_type='free' OR (auth.uid() IS NOT NULL AND thesis_commerce.can_read_version(t.protected_version_id)));
 IF result IS NOT NULL THEN RETURN result; END IF;
 RETURN public.read_thesis_devnet_anchor(_thesis_id);
END $$;
REVOKE ALL ON FUNCTION public.read_thesis_proof(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_thesis_proof(uuid) TO anon,authenticated,service_role;

-- Explicit allowlist: no snapshot, reasoning, evidence, attachments or protected body.
CREATE FUNCTION public.read_thesis_proof_commitment(_thesis_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('thesis_id',a.thesis_id,'author_id',a.author_id,'signer',a.signer,
 'cluster',a.cluster,'schema_version',a.schema_version,'content_hash',a.content_hash,
 'prepared_at',a.prepared_at,'signature',a.signature,'finalized_slot',a.finalized_slot,
 'block_time',a.block_time,'verified_at',a.verified_at)
 FROM public.thesis_publication_proofs a JOIN public.theses t ON t.id=a.thesis_id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')
$$;
REVOKE ALL ON FUNCTION public.read_thesis_proof_commitment(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_thesis_proof_commitment(uuid) TO anon,authenticated,service_role;

CREATE FUNCTION public.prepare_thesis_mainnet_anchor(_thesis_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; a public.thesis_publication_proofs; w text; doc text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Author sign-in required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.theses WHERE id=_thesis_id FOR SHARE;
 IF NOT FOUND OR t.author_id IS DISTINCT FROM auth.uid() OR t.is_demo OR t.status NOT IN ('published','resolved')
 THEN RAISE EXCEPTION 'Only your published thesis can be anchored' USING ERRCODE='42501'; END IF;
 -- Existing devnet proofs keep their original network and recovery path.
 IF EXISTS(SELECT 1 FROM public.thesis_devnet_anchors WHERE thesis_id=t.id)
 AND NOT EXISTS(SELECT 1 FROM public.thesis_publication_proofs WHERE thesis_id=t.id)
 THEN RETURN public.prepare_thesis_devnet_anchor(_thesis_id); END IF;
 SELECT address INTO w FROM public.read_embedded_wallet_metadata() WHERE chain_type='solana';
 IF w IS NULL THEN RAISE EXCEPTION 'Connect your THESIS Solana wallet first'; END IF;
 doc:=thesis_private.publication_snapshot(t);
 -- Historical unanchored theses are frozen now, never backdated to publication time.
 INSERT INTO public.thesis_publication_proofs(thesis_id,author_id,snapshot_text,content_hash)
 VALUES(t.id,t.author_id,doc,encode(sha256(convert_to(doc,'UTF8')),'hex')) ON CONFLICT(thesis_id) DO NOTHING;
 SELECT * INTO STRICT a FROM public.thesis_publication_proofs WHERE thesis_id=t.id FOR UPDATE;
 IF a.snapshot_text<>doc OR (a.signer IS NOT NULL AND a.signer<>w) THEN RAISE EXCEPTION 'Saved proof differs from the original thesis or wallet'; END IF;
 IF a.signer IS NULL THEN
  UPDATE public.thesis_publication_proofs SET signer=w WHERE thesis_id=t.id RETURNING * INTO a;
 END IF;
 RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
END $$;
REVOKE ALL ON FUNCTION public.prepare_thesis_mainnet_anchor(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_thesis_mainnet_anchor(uuid) TO authenticated;

CREATE FUNCTION public.record_thesis_mainnet_anchor(_thesis_id uuid,_signature text,_slot bigint,_block_time timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.thesis_publication_proofs; t public.theses;
BEGIN
 SELECT * INTO a FROM public.thesis_publication_proofs WHERE thesis_id=_thesis_id FOR UPDATE;
 IF NOT FOUND OR a.signer IS NULL THEN RAISE EXCEPTION 'Prepare the original proof first'; END IF;
 SELECT * INTO STRICT t FROM public.theses WHERE id=_thesis_id;
 IF t.is_demo OR a.snapshot_text<>thesis_private.publication_snapshot(t)
 OR _block_time<date_trunc('second',t.created_at) OR _block_time<a.prepared_at-interval '2 minutes' OR _block_time>now()+interval '1 minute'
 OR _block_time IS NULL OR _signature IS NULL OR _slot IS NULL THEN RAISE EXCEPTION 'Proof does not match its original record'; END IF;
 IF a.signature IS NOT NULL THEN
  IF (a.signature,a.finalized_slot,a.block_time) IS DISTINCT FROM (_signature,_slot,_block_time) THEN RAISE EXCEPTION 'Proof already has an immutable receipt'; END IF;
  RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
 END IF;
 UPDATE public.thesis_publication_proofs SET signature=_signature,finalized_slot=_slot,block_time=_block_time,verified_at=now()
 WHERE thesis_id=_thesis_id RETURNING * INTO a;
 RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
END $$;
REVOKE ALL ON FUNCTION public.record_thesis_mainnet_anchor(uuid,text,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_thesis_mainnet_anchor(uuid,text,bigint,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
