-- Reuse receipts: a null thesis_id means a direct profile tip.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.thesis_tips ALTER COLUMN thesis_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION public.guard_thesis_tip() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'quoted' OR NEW.signature IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.finalized_slot IS NOT NULL THEN RAISE EXCEPTION 'New tips must be unpaid'; END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=NEW.session_id AND user_id=NEW.payer_id AND (not_after IS NULL OR not_after>now())) THEN RAISE EXCEPTION 'Active payer session required'; END IF;
  IF NEW.thesis_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.theses WHERE id=NEW.thesis_id AND author_id=NEW.creator_id AND NOT is_demo AND status IN ('published','resolved')) THEN RAISE EXCEPTION 'Published thesis author required'; END IF;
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

-- Invoker rights preserve participant RLS; callers cannot choose another account.
CREATE FUNCTION public.my_tip_dashboard(_direction text DEFAULT 'received', _page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to view tips'; END IF;
 IF _direction NOT IN ('sent','received') OR _page<0 OR _page>100000 THEN RAISE EXCEPTION 'Invalid tips page'; END IF;
 SELECT jsonb_build_object(
  'sent_atomic', coalesce(sum(gross_atomic) FILTER(WHERE payer_id=auth.uid()),0)::text,
  'earned_atomic', coalesce(sum(creator_atomic) FILTER(WHERE creator_id=auth.uid()),0)::text,
  'sent_count', count(*) FILTER(WHERE payer_id=auth.uid()),
  'received_count', count(*) FILTER(WHERE creator_id=auth.uid())
 ) INTO result FROM public.thesis_tips WHERE status='confirmed' AND (payer_id=auth.uid() OR creator_id=auth.uid());
 RETURN result || jsonb_build_object('rows', coalesce((
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC,r.id DESC) FROM (
   SELECT id, thesis_id, payer_id, creator_id, gross_atomic::text, creator_atomic::text,
    platform_atomic::text, signature, created_at, verified_at
   FROM public.thesis_tips WHERE status='confirmed' AND
    ((_direction='sent' AND payer_id=auth.uid()) OR (_direction='received' AND creator_id=auth.uid()))
   ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET _page*20
  ) r
 ),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.my_tip_dashboard(text,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.my_tip_dashboard(text,integer) TO authenticated;
COMMIT;
