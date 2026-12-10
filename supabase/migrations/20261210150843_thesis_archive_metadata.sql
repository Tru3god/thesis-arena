-- Archive metadata is administrative; original publication fields and proofs stay immutable.
BEGIN;
ALTER TABLE public.theses ADD COLUMN archived_at timestamptz;
ALTER TABLE public.theses ADD COLUMN archive_reason text;
ALTER TABLE public.theses ADD CONSTRAINT thesis_archive_shape CHECK (
 (archived_at IS NULL AND archive_reason IS NULL) OR
 (archived_at IS NOT NULL AND archive_reason IS NOT NULL AND length(trim(archive_reason)) BETWEEN 1 AND 500)
);
CREATE FUNCTION thesis_private.guard_archive_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF (TG_OP='INSERT' AND (NEW.archived_at IS NOT NULL OR NEW.archive_reason IS NOT NULL))
 OR (TG_OP='UPDATE' AND (NEW.archived_at,NEW.archive_reason) IS DISTINCT FROM (OLD.archived_at,OLD.archive_reason)) THEN
  IF current_user NOT IN ('postgres','supabase_admin','service_role') THEN
   RAISE EXCEPTION 'Only administrators can archive a thesis' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.guard_archive_metadata() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER thesis_archive_admin BEFORE INSERT OR UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.guard_archive_metadata();

CREATE OR REPLACE FUNCTION public.research_activity(_user_id uuid, _include_private boolean DEFAULT false, _page integer DEFAULT 0)
 RETURNS TABLE(event_id uuid, kind text, thesis_id uuid, slug text, headline text, occurred_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
 IF _page<0 OR _page>10000 THEN RAISE EXCEPTION 'Invalid activity page'; END IF;
 IF _include_private AND auth.uid() IS DISTINCT FROM _user_id THEN RAISE EXCEPTION 'Private activity belongs to the account owner' USING ERRCODE='42501'; END IF;
 IF _include_private THEN
 RETURN QUERY
 WITH events AS (
 SELECT t.id,'published'::text,t.id AS tid,t.slug,t.headline,t.created_at AS at FROM public.theses t
 WHERE t.author_id=_user_id AND NOT t.is_demo AND t.archived_at IS NULL AND t.status IN ('published','resolved')
 UNION ALL
 SELECT u.id,'updated'::text,t.id,t.slug,t.headline,u.created_at FROM public.thesis_updates u JOIN public.theses t ON t.id=u.thesis_id
 WHERE u.author_id=_user_id AND t.author_id=_user_id AND NOT t.is_demo AND t.archived_at IS NULL AND t.status IN ('published','resolved')
 UNION ALL
 SELECT s.id,'saved'::text,t.id,t.slug,t.headline,s.created_at FROM public.saved_theses s JOIN public.theses t ON t.id=s.thesis_id
 WHERE _include_private AND s.user_id=_user_id AND s.user_id=auth.uid() AND NOT t.is_demo AND t.archived_at IS NULL AND t.status IN ('published','resolved')
 ) SELECT * FROM events ORDER BY at DESC,id DESC LIMIT 21 OFFSET _page*20;
 ELSE
 RETURN QUERY
 WITH events AS (
 SELECT t.id,'published'::text,t.id AS tid,t.slug,t.headline,t.created_at AS at FROM public.theses t
 WHERE t.author_id=_user_id AND NOT t.is_demo AND t.archived_at IS NULL AND t.status IN ('published','resolved')
 UNION ALL
 SELECT u.id,'updated'::text,t.id,t.slug,t.headline,u.created_at FROM public.thesis_updates u JOIN public.theses t ON t.id=u.thesis_id
 WHERE u.author_id=_user_id AND t.author_id=_user_id AND NOT t.is_demo AND t.archived_at IS NULL AND t.status IN ('published','resolved')

 ) SELECT * FROM events ORDER BY at DESC,id DESC LIMIT 21 OFFSET _page*20;
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.thesis_profile_stats(_user_id uuid)
 RETURNS TABLE(published bigint, open bigint, resolved bigint, expired bigint, eligible bigint, correct bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH records AS (
  SELECT resolved_at,expires_at,prediction_outcome,
   (resolved_at IS NOT NULL AND resolution_verified_at IS NOT NULL AND prediction_outcome IN ('correct','incorrect')
    AND resolution_source IS NOT NULL AND expires_at IS NOT NULL AND expires_at>created_at
    AND ((access_type='free' AND target_price IS NOT NULL AND target_price>0 AND length(trim(invalidation))>=10 AND resolution_accuracy_eligible IS DISTINCT FROM false)
      OR (access_type IN ('premium','super') AND resolution_method='automatic' AND resolution_accuracy_eligible=true))) qualifies
  FROM public.theses WHERE author_id=_user_id AND NOT is_demo AND archived_at IS NULL AND status IN ('published','resolved')
 ) SELECT count(*),count(*) FILTER (WHERE resolved_at IS NULL AND (expires_at IS NULL OR expires_at>=now())),
 count(*) FILTER (WHERE resolved_at IS NOT NULL),count(*) FILTER (WHERE resolved_at IS NULL AND expires_at<now()),
 count(*) FILTER (WHERE qualifies),count(*) FILTER (WHERE qualifies AND prediction_outcome='correct') FROM records
$function$;

CREATE OR REPLACE FUNCTION thesis_analytics.portfolio_metrics(_user_id uuid)
RETURNS TABLE(views bigint,agrees bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH records AS (SELECT id FROM public.theses WHERE author_id=_user_id AND NOT is_demo AND archived_at IS NULL AND status IN ('published','resolved'))
 SELECT (SELECT count(*) FROM public.thesis_views v JOIN records t ON t.id=v.thesis_id),
 (SELECT count(*) FROM public.thesis_votes v JOIN records t ON t.id=v.thesis_id WHERE v.side='agree');
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
