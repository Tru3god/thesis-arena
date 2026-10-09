-- Direct, noncustodial Solana USDC tips. Preserve all existing commerce records.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('public.thesis_tips') IS NOT NULL THEN RAISE EXCEPTION 'Tip implementation already exists: inspect before proceeding'; END IF;
 IF to_regclass('public.user_embedded_wallets') IS NULL OR to_regclass('public.theses') IS NULL OR to_regclass('public.profiles') IS NULL THEN RAISE EXCEPTION 'Existing wallet, profile and thesis schema required'; END IF;
END $$;
CREATE TABLE public.thesis_tips (
 id uuid PRIMARY KEY,
 thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
 payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL,
 creator_handle text NOT NULL,
 network text NOT NULL DEFAULT 'solana' CHECK(network='solana'),
 mint text NOT NULL DEFAULT 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' CHECK(mint='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
 payer_address text NOT NULL, creator_address text NOT NULL, treasury_address text NOT NULL,
 gross_atomic bigint NOT NULL CHECK(gross_atomic BETWEEN 100000 AND 10000000000 AND gross_atomic%10=0),
 creator_atomic bigint NOT NULL, platform_atomic bigint NOT NULL,
 quote jsonb NOT NULL, message_digest text NOT NULL CHECK(message_digest ~ '^[0-9a-f]{64}$'),
 signature text UNIQUE CHECK(signature IS NULL OR signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
 status text NOT NULL DEFAULT 'quoted' CHECK(status IN ('quoted','submitted','confirmed','failed')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 verified_at timestamptz, finalized_slot bigint,
 CHECK(payer_id<>creator_id AND payer_address<>creator_address AND payer_address<>treasury_address AND creator_address<>treasury_address),
 CHECK(creator_atomic=gross_atomic*9/10 AND platform_atomic=gross_atomic/10 AND creator_atomic+platform_atomic=gross_atomic),
 CHECK((status='quoted' AND signature IS NULL AND verified_at IS NULL AND finalized_slot IS NULL)
 OR (status='submitted' AND signature IS NOT NULL AND verified_at IS NULL AND finalized_slot IS NULL)
 OR (status IN ('confirmed','failed') AND signature IS NOT NULL AND verified_at IS NOT NULL AND finalized_slot IS NOT NULL AND finalized_slot>0))
);
CREATE INDEX thesis_tips_payer ON public.thesis_tips(payer_id,created_at DESC);
CREATE INDEX thesis_tips_creator ON public.thesis_tips(creator_id,created_at DESC);
CREATE INDEX thesis_tips_thesis ON public.thesis_tips(thesis_id,created_at DESC);
ALTER TABLE public.thesis_tips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_tips FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(id,thesis_id,payer_id,creator_id,network,mint,gross_atomic,creator_atomic,platform_atomic,signature,status,created_at,verified_at) ON public.thesis_tips TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.thesis_tips TO service_role;
CREATE POLICY tip_participants_read ON public.thesis_tips FOR SELECT TO authenticated USING(payer_id=(SELECT auth.uid()) OR creator_id=(SELECT auth.uid()));
CREATE FUNCTION public.guard_thesis_tip() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'quoted' OR NEW.signature IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.finalized_slot IS NOT NULL THEN RAISE EXCEPTION 'New tips must be unpaid'; END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=NEW.session_id AND user_id=NEW.payer_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active payer session required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.theses WHERE id=NEW.thesis_id AND author_id=NEW.creator_id AND NOT is_demo AND status IN ('published','resolved')) THEN RAISE EXCEPTION 'Published thesis author required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.user_embedded_wallets WHERE user_id=NEW.payer_id AND chain_type='solana' AND address=NEW.payer_address AND status='ready') OR NOT EXISTS(SELECT 1 FROM public.user_embedded_wallets WHERE user_id=NEW.creator_id AND chain_type='solana' AND address=NEW.creator_address AND status='ready') THEN RAISE EXCEPTION 'Verified embedded wallets required'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.payer_id::text,1234));
  IF (SELECT count(*) FROM public.thesis_tips WHERE payer_id=NEW.payer_id AND created_at>now()-interval '1 minute')>=5 THEN RAISE EXCEPTION 'Wait before preparing more tips'; END IF;
  NEW.created_at:=now();
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Tip records cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-ARRAY['signature','status','verified_at','finalized_slot']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['signature','status','verified_at','finalized_slot']) THEN RAISE EXCEPTION 'Tip terms are immutable'; END IF;
 IF OLD.status IN ('confirmed','failed') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Finalized tip receipts are immutable'; END IF;
 IF OLD.signature IS NOT NULL AND NEW.signature IS DISTINCT FROM OLD.signature THEN RAISE EXCEPTION 'Tip signature cannot be replaced'; END IF;
 IF NEW.status<>OLD.status AND NOT ((OLD.status='quoted' AND NEW.status='submitted') OR (OLD.status='submitted' AND NEW.status IN ('confirmed','failed'))) THEN RAISE EXCEPTION 'Invalid tip transition'; END IF;
 IF OLD.status='submitted' AND NEW.status IN ('confirmed','failed') THEN NEW.verified_at:=now(); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_thesis_tip() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER thesis_tips_guard BEFORE INSERT OR UPDATE OR DELETE ON public.thesis_tips FOR EACH ROW EXECUTE FUNCTION public.guard_thesis_tip();
COMMIT;
