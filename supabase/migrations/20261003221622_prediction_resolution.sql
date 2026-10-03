-- Additive resolution workflow. Original thesis fields and historical results are preserved.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
 IF to_regprocedure('public.thesis_profile_stats(uuid)') IS NULL THEN RAISE EXCEPTION 'Verify public profiles before adding resolution'; END IF;
 IF to_regclass('public.thesis_resolution_requests') IS NOT NULL OR to_regclass('thesis_private.resolution_reviewers') IS NOT NULL
 OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('thesis_can_review','thesis_review_resolution'))
 OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='resolution_accuracy_eligible')
 THEN RAISE EXCEPTION 'Existing resolution workflow found; inspect and reconcile without replacing data'; END IF;
END $$;
CREATE TABLE thesis_private.resolution_reviewers (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE thesis_private.resolution_reviewers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON thesis_private.resolution_reviewers FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.thesis_can_review() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM thesis_private.resolution_reviewers WHERE user_id=auth.uid())
$$;
REVOKE ALL ON FUNCTION public.thesis_can_review() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_can_review() TO authenticated;

ALTER TABLE public.theses ADD COLUMN resolution_accuracy_eligible boolean;
CREATE POLICY thesis_resolution_no_self_eligibility ON public.theses AS RESTRICTIVE
 FOR INSERT TO anon,authenticated WITH CHECK (resolution_accuracy_eligible IS NULL);
CREATE TABLE public.thesis_resolution_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 thesis_id uuid NOT NULL CONSTRAINT resolution_requests_thesis_fk REFERENCES public.theses(id) ON DELETE RESTRICT,
 author_id uuid NOT NULL CONSTRAINT resolution_requests_author_fk REFERENCES public.profiles(id) ON DELETE RESTRICT,
 claimed_outcome text NOT NULL CHECK (claimed_outcome IN ('correct','incorrect','void')),
 explanation text NOT NULL CHECK (length(trim(explanation)) BETWEEN 40 AND 4000),
 evidence_url text NOT NULL CHECK (length(evidence_url)<=1000 AND evidence_url ~ '^https://[^[:space:]]+$'),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 reviewed_by uuid CONSTRAINT resolution_requests_reviewer_fk REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reviewed_at timestamptz,
 review_notes text,
 verified_outcome text CHECK (verified_outcome IS NULL OR verified_outcome IN ('correct','incorrect','void')),
 verification_source text,
 accuracy_eligible boolean,
 price_check jsonb,
 CONSTRAINT resolution_requests_review_state CHECK (
  (status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_notes IS NULL AND verified_outcome IS NULL AND verification_source IS NULL AND accuracy_eligible IS NULL AND price_check IS NULL)
  OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_by<>author_id AND reviewed_at IS NOT NULL AND review_notes IS NOT NULL AND length(trim(review_notes)) BETWEEN 40 AND 4000
    AND ((status='rejected' AND verified_outcome IS NULL AND verification_source IS NULL AND accuracy_eligible=false AND price_check IS NULL) OR (status='approved' AND verified_outcome IS NOT NULL AND verification_source IS NOT NULL AND verification_source ~ '^https://[^[:space:]]+$' AND accuracy_eligible IS NOT NULL))))
);
CREATE UNIQUE INDEX resolution_requests_one_pending ON public.thesis_resolution_requests(thesis_id) WHERE status='pending';
CREATE INDEX resolution_requests_thesis_date ON public.thesis_resolution_requests(thesis_id,created_at DESC,id DESC);
CREATE INDEX resolution_requests_pending_date ON public.thesis_resolution_requests(created_at,id) WHERE status='pending';
CREATE INDEX resolution_requests_author ON public.thesis_resolution_requests(author_id);
CREATE INDEX resolution_requests_reviewer ON public.thesis_resolution_requests(reviewed_by);
-- Serialize claims with finalization so a racing insert cannot queue a resolved thesis.
CREATE FUNCTION thesis_private.guard_resolution_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE thesis public.theses;
BEGIN
 IF auth.uid() IS NULL OR NEW.author_id<>auth.uid() THEN RAISE EXCEPTION 'Only the author may request resolution' USING ERRCODE='42501'; END IF;
 SELECT * INTO thesis FROM public.theses WHERE id=NEW.thesis_id FOR UPDATE;
 IF NOT FOUND OR thesis.author_id IS DISTINCT FROM auth.uid() OR thesis.is_demo OR thesis.resolved_at IS NOT NULL
 THEN RAISE EXCEPTION 'Only unresolved published theses owned by you can be submitted' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.guard_resolution_insert() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER resolution_requests_guard BEFORE INSERT ON public.thesis_resolution_requests
 FOR EACH ROW EXECUTE FUNCTION thesis_private.guard_resolution_insert();
CREATE TRIGGER resolution_requests_stamp BEFORE INSERT ON public.thesis_resolution_requests
 FOR EACH ROW EXECUTE FUNCTION thesis_private.stamp_record();
ALTER TABLE public.thesis_resolution_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_resolution_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.thesis_resolution_requests TO anon, authenticated;
GRANT INSERT ON public.thesis_resolution_requests TO authenticated;
CREATE POLICY resolution_requests_public_read ON public.thesis_resolution_requests FOR SELECT TO anon,authenticated USING(true);
CREATE POLICY resolution_requests_author_insert ON public.thesis_resolution_requests FOR INSERT TO authenticated
 WITH CHECK (author_id=(SELECT auth.uid()) AND status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_notes IS NULL
 AND verified_outcome IS NULL AND verification_source IS NULL AND accuracy_eligible IS NULL AND price_check IS NULL
 AND EXISTS (SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND t.author_id=(SELECT auth.uid()) AND NOT t.is_demo AND t.resolved_at IS NULL));
CREATE FUNCTION thesis_private.protect_resolution_request() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Resolution audit history cannot be deleted'; END IF;
 IF OLD.status<>'pending' OR (NEW.id,NEW.thesis_id,NEW.author_id,NEW.claimed_outcome,NEW.explanation,NEW.evidence_url,NEW.created_at)
 IS DISTINCT FROM (OLD.id,OLD.thesis_id,OLD.author_id,OLD.claimed_outcome,OLD.explanation,OLD.evidence_url,OLD.created_at)
 THEN RAISE EXCEPTION 'Resolution request and completed review are immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.protect_resolution_request() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER resolution_requests_immutable BEFORE UPDATE OR DELETE ON public.thesis_resolution_requests
 FOR EACH ROW EXECUTE FUNCTION thesis_private.protect_resolution_request();

-- Bounded privileged operation: membership, independence and state checked before writes.
-- No API role receives direct UPDATE on theses or resolution requests.
CREATE FUNCTION public.thesis_review_resolution(_request_id uuid,_decision text,_outcome text,_notes text,_source text,_eligible boolean,_price_check jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request public.thesis_resolution_requests; thesis public.theses; reviewer uuid:=auth.uid();
BEGIN
 IF reviewer IS NULL OR NOT public.thesis_can_review() THEN RAISE EXCEPTION 'Reviewer access required' USING ERRCODE='42501'; END IF;
 IF _decision IS NULL OR _decision NOT IN ('approved','rejected') OR length(trim(coalesce(_notes,''))) NOT BETWEEN 40 AND 4000 THEN RAISE EXCEPTION 'Provide a review decision and 40-4000 characters explaining the original criteria'; END IF;
 SELECT * INTO request FROM public.thesis_resolution_requests WHERE id=_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resolution request not found'; END IF;
 IF request.author_id=reviewer THEN RAISE EXCEPTION 'You cannot review your own thesis' USING ERRCODE='42501'; END IF;
 IF request.status<>'pending' THEN RAISE EXCEPTION 'This request has already been reviewed'; END IF;
 SELECT * INTO thesis FROM public.theses WHERE id=request.thesis_id FOR UPDATE;
 IF thesis.resolved_at IS NOT NULL THEN RAISE EXCEPTION 'This thesis is already resolved'; END IF;
 IF _decision='approved' THEN
  IF _outcome IS NULL OR _outcome NOT IN ('correct','incorrect','void') OR _eligible IS NULL
   OR _source IS NULL OR length(_source)>1000 OR _source !~ '^https://[^[:space:]]+$' THEN RAISE EXCEPTION 'An outcome, HTTPS verification source and eligibility decision are required'; END IF;
  IF _eligible AND (_outcome='void' OR thesis.target_price IS NULL OR thesis.target_price<=0 OR thesis.expires_at IS NULL OR thesis.expires_at<=thesis.created_at OR length(trim(thesis.invalidation))<10)
  THEN RAISE EXCEPTION 'This prediction is not eligible for historical accuracy'; END IF;
  IF _price_check IS NOT NULL AND (jsonb_typeof(_price_check)<>'object' OR octet_length(_price_check::text)>10000) THEN RAISE EXCEPTION 'Invalid price evidence'; END IF;
  UPDATE public.theses SET resolved_at=now(),resolution=trim(_notes),prediction_outcome=_outcome,
   resolution_verified_at=now(),resolution_source=_source,resolution_accuracy_eligible=_eligible WHERE id=thesis.id;
 END IF;
 UPDATE public.thesis_resolution_requests SET status=_decision,reviewed_by=reviewer,reviewed_at=now(),review_notes=trim(_notes),
  verified_outcome=CASE WHEN _decision='approved' THEN _outcome END,
  verification_source=CASE WHEN _decision='approved' THEN _source END,
  accuracy_eligible=CASE WHEN _decision='approved' THEN _eligible ELSE false END,
  price_check=CASE WHEN _decision='approved' THEN _price_check END WHERE id=request.id;
 RETURN thesis.id;
END $$;
REVOKE ALL ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) TO authenticated;

-- Keep the signature and legacy verified-record behavior; new reviews explicitly
-- exclude ambiguous or unmeasurable original criteria from the denominator.
CREATE OR REPLACE FUNCTION public.thesis_profile_stats(_user_id uuid)
RETURNS TABLE(published bigint,open bigint,resolved bigint,expired bigint,eligible bigint,correct bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH records AS (
  SELECT resolved_at,expires_at,prediction_outcome,
   (resolved_at IS NOT NULL AND resolution_verified_at IS NOT NULL AND prediction_outcome IN ('correct','incorrect')
    AND resolution_source IS NOT NULL AND target_price IS NOT NULL AND target_price>0 AND expires_at IS NOT NULL AND expires_at>created_at
    AND length(trim(invalidation))>=10 AND resolution_accuracy_eligible IS DISTINCT FROM false) qualifies
  FROM public.theses WHERE author_id=_user_id AND NOT is_demo AND status IN ('published','resolved')
 ) SELECT count(*),count(*) FILTER (WHERE resolved_at IS NULL AND (expires_at IS NULL OR expires_at>=now())),
 count(*) FILTER (WHERE resolved_at IS NOT NULL),count(*) FILTER (WHERE resolved_at IS NULL AND expires_at<now()),
 count(*) FILTER (WHERE qualifies),count(*) FILTER (WHERE qualifies AND prediction_outcome='correct') FROM records
$$;
REVOKE ALL ON FUNCTION public.thesis_profile_stats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.thesis_profile_stats(uuid) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
