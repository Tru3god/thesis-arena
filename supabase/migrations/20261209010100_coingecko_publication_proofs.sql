-- Add policy only to NEW CoinGecko originals. Legacy NULL-provider snapshots retain exact bytes.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION thesis_private.publication_snapshot(t public.theses) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc jsonb; body text; images text[];
BEGIN
 doc:=thesis_private.devnet_anchor_snapshot(t)::jsonb;
 IF t.access_type<>'free' THEN
  SELECT c.content,c.image_paths INTO body,images FROM thesis_commerce.version_content c WHERE c.version_id=t.protected_version_id;
  IF body IS NULL THEN RAISE EXCEPTION 'Protected original unavailable for fingerprinting'; END IF;
  doc:=doc||jsonb_build_object('protectedOriginal',body,'protectedImages',images,'accessType',t.access_type);
 END IF;
 IF t.verification_provider='coingecko' THEN
  doc:=doc||jsonb_build_object('verificationPolicy',jsonb_build_object(
   'version',2,'provider','coingecko','plan','analyst','confirmationDelaySeconds',172800,
   'intervalSeconds',CASE WHEN t.market_identity IS NULL THEN 3600 ELSE 1 END,
   'reference',t.verification_reference));
 END IF;
 RETURN doc::text;
END $$;
REVOKE ALL ON FUNCTION thesis_private.publication_snapshot(public.theses) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
