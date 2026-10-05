-- Additive: preserve Stage B originals, identities, policies and records.
ALTER TABLE public.theses ADD COLUMN IF NOT EXISTS market_identity jsonb;
ALTER TABLE public.theses ADD COLUMN IF NOT EXISTS market_baseline jsonb;
ALTER TABLE public.theses ADD CONSTRAINT thesis_onchain_identity_check CHECK (
 market_identity IS NULL OR (
  market_token_id IS NULL AND jsonb_typeof(market_identity) = 'object'
  AND market_identity ?& ARRAY['network','address']
  AND market_identity - ARRAY['network','address'] = '{}'::jsonb
  AND CASE WHEN market_identity->>'network' = 'solana'
    THEN market_identity->>'address' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    ELSE market_identity->>'network' IN ('ethereum','base','bsc','arbitrum','polygon')
      AND market_identity->>'address' ~ '^0x[0-9a-f]{40}$' END
  AND jsonb_typeof(market_identity->'network') = 'string'
  AND jsonb_typeof(market_identity->'address') = 'string'
 ) IS TRUE);
ALTER TABLE public.theses ADD CONSTRAINT thesis_baseline_shape CHECK (
 market_baseline IS NULL OR (jsonb_typeof(market_baseline) = 'object' AND octet_length(market_baseline::text) <= 2048));
-- Baselines are untrusted until their server HMAC is verified; JSON alone grants no authority.
CREATE FUNCTION thesis_private.protect_market_snapshot() RETURNS trigger
 LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF (NEW.market_identity,NEW.market_baseline) IS DISTINCT FROM (OLD.market_identity,OLD.market_baseline) THEN
  RAISE EXCEPTION 'Published token identity and publication snapshot are immutable';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.protect_market_snapshot() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_market_snapshot_immutable BEFORE UPDATE ON public.theses
 FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_market_snapshot();
CREATE INDEX theses_onchain_latest ON public.theses ((market_identity->>'network'),(market_identity->>'address'),created_at DESC,id DESC)
 WHERE market_identity IS NOT NULL AND NOT is_demo AND status IN ('published','resolved');
COMMENT ON COLUMN public.theses.market_baseline IS 'Publication USD snapshot signed by application server. Never trust or count an unverified payload.';
