-- Optional devnet commitments. No existing thesis, outcome, wallet or job is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.thesis_devnet_anchors (
 thesis_id uuid PRIMARY KEY REFERENCES public.theses(id) ON DELETE RESTRICT,
 author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 signer text NOT NULL CHECK(signer ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 cluster text NOT NULL DEFAULT 'devnet' CHECK(cluster='devnet'),
 schema_version integer NOT NULL DEFAULT 1 CHECK(schema_version=1),
 snapshot_text text NOT NULL CHECK(octet_length(snapshot_text) BETWEEN 1 AND 100000),
 content_hash text NOT NULL CHECK(content_hash=encode(sha256(convert_to(snapshot_text,'UTF8')),'hex')),
 prepared_at timestamptz NOT NULL DEFAULT now(),
 signature text UNIQUE CHECK(signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 finalized_slot bigint CHECK(finalized_slot>0),
 block_time timestamptz,
 verified_at timestamptz,
 CHECK((signature IS NULL AND finalized_slot IS NULL AND block_time IS NULL AND verified_at IS NULL)
 OR (signature IS NOT NULL AND finalized_slot IS NOT NULL AND block_time IS NOT NULL AND verified_at IS NOT NULL))
);
ALTER TABLE public.thesis_devnet_anchors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_devnet_anchors FROM PUBLIC,anon,authenticated,service_role;
-- Use restricted RPCs, including for service writes.
CREATE FUNCTION thesis_private.guard_devnet_anchor() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Original proof records cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-ARRAY['signature','finalized_slot','block_time','verified_at'])
 IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['signature','finalized_slot','block_time','verified_at'])
 OR OLD.signature IS NOT NULL THEN RAISE EXCEPTION 'Original proof and finalized receipt are immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.guard_devnet_anchor() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER thesis_devnet_anchor_immutable BEFORE UPDATE OR DELETE ON public.thesis_devnet_anchors
FOR EACH ROW EXECUTE FUNCTION thesis_private.guard_devnet_anchor();

CREATE FUNCTION thesis_private.devnet_anchor_snapshot(t public.theses) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('schema','thesis-proof-v1','thesisId',t.id,'authorId',t.author_id,
 'publishedAt',to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'asset',t.asset,'ticker',t.ticker,'position',t.position,'headline',t.headline,'reasoning',t.reasoning,
 'conviction',t.conviction,'horizon',t.horizon,'target',t.target,'targetPrice',t.target_price::text,
 'deadline',CASE WHEN t.expires_at IS NULL THEN NULL ELSE to_char(t.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
 'invalidation',t.invalidation,'evidence',t.evidence,'imagePaths',t.image_paths,
 'marketTokenId',t.market_token_id,'marketIdentity',t.market_identity,'marketBaseline',t.market_baseline,
 'settlementRule',t.settlement_rule)::text
$$;
REVOKE ALL ON FUNCTION thesis_private.devnet_anchor_snapshot(public.theses) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.prepare_thesis_devnet_anchor(_thesis_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.theses; a public.thesis_devnet_anchors; w text; doc text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Author sign-in required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.theses WHERE id=_thesis_id FOR SHARE;
 IF NOT FOUND OR t.author_id IS DISTINCT FROM auth.uid() OR t.is_demo OR t.status NOT IN ('published','resolved')
 OR t.access_type<>'free' THEN RAISE EXCEPTION 'Only your published free thesis can be anchored' USING ERRCODE='42501'; END IF;
 SELECT address INTO w FROM public.read_embedded_wallet_metadata() WHERE chain_type='solana';
 IF w IS NULL THEN RAISE EXCEPTION 'Connect your THESIS Solana wallet first'; END IF;
 doc:=thesis_private.devnet_anchor_snapshot(t);
 INSERT INTO public.thesis_devnet_anchors(thesis_id,author_id,signer,snapshot_text,content_hash)
 VALUES(t.id,t.author_id,w,doc,encode(sha256(convert_to(doc,'UTF8')),'hex')) ON CONFLICT(thesis_id) DO NOTHING;
 SELECT * INTO STRICT a FROM public.thesis_devnet_anchors WHERE thesis_id=t.id;
 IF a.signer<>w OR a.snapshot_text<>thesis_private.devnet_anchor_snapshot(t) THEN RAISE EXCEPTION 'Saved proof differs from the original thesis or wallet'; END IF;
 RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
END $$;
REVOKE ALL ON FUNCTION public.prepare_thesis_devnet_anchor(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_thesis_devnet_anchor(uuid) TO authenticated;

CREATE FUNCTION public.read_thesis_devnet_anchor(_thesis_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT to_jsonb(a)||jsonb_build_object('original_matches',a.snapshot_text=thesis_private.devnet_anchor_snapshot(t)) FROM public.thesis_devnet_anchors a JOIN public.theses t ON t.id=a.thesis_id
 WHERE t.id=_thesis_id AND NOT t.is_demo AND t.access_type='free' AND t.status IN ('published','resolved')
 AND (a.signature IS NOT NULL OR a.author_id=auth.uid())
$$;
REVOKE ALL ON FUNCTION public.read_thesis_devnet_anchor(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_thesis_devnet_anchor(uuid) TO anon,authenticated,service_role;

CREATE FUNCTION public.record_thesis_devnet_anchor(_thesis_id uuid,_signature text,_slot bigint,_block_time timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.thesis_devnet_anchors; t public.theses;
BEGIN
 SELECT * INTO a FROM public.thesis_devnet_anchors WHERE thesis_id=_thesis_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Prepare the original proof first'; END IF;
 SELECT * INTO STRICT t FROM public.theses WHERE id=_thesis_id;
 IF t.is_demo OR t.access_type<>'free' OR a.snapshot_text<>thesis_private.devnet_anchor_snapshot(t)
 OR _block_time<date_trunc('second',t.created_at) OR _block_time<a.prepared_at-interval '2 minutes' OR _block_time>now()+interval '1 minute'
 OR _block_time IS NULL OR _signature IS NULL OR _slot IS NULL THEN RAISE EXCEPTION 'Proof does not match its original record'; END IF;
 IF a.signature IS NOT NULL THEN
  IF (a.signature,a.finalized_slot,a.block_time) IS DISTINCT FROM (_signature,_slot,_block_time) THEN RAISE EXCEPTION 'Proof already has an immutable receipt'; END IF;
  RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
 END IF;
 UPDATE public.thesis_devnet_anchors SET signature=_signature,finalized_slot=_slot,block_time=_block_time,verified_at=now()
 WHERE thesis_id=_thesis_id RETURNING * INTO a;
 RETURN to_jsonb(a)||jsonb_build_object('original_matches',true);
END $$;
REVOKE ALL ON FUNCTION public.record_thesis_devnet_anchor(uuid,text,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_thesis_devnet_anchor(uuid,text,bigint,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
