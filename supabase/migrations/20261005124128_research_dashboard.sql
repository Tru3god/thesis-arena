-- Additive research portfolios; preserve all Stage B data and immutable publications.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regnamespace('thesis_analytics') IS NULL OR to_regclass('public.thesis_views') IS NULL THEN
  RAISE EXCEPTION 'Apply unique thesis views first'; END IF;
 IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='research_label')
  OR to_regclass('public.profile_featured_theses') IS NOT NULL OR to_regclass('public.thesis_drafts') IS NOT NULL
  OR to_regclass('public.research_collections') IS NOT NULL OR to_regclass('public.research_collection_items') IS NOT NULL
  OR to_regprocedure('public.research_portfolio_metrics(uuid)') IS NOT NULL
  OR to_regprocedure('thesis_analytics.portfolio_metrics(uuid)') IS NOT NULL
  OR to_regprocedure('thesis_analytics.research_touch()') IS NOT NULL
  OR to_regprocedure('thesis_analytics.featured_guard()') IS NOT NULL
  OR to_regprocedure('public.research_activity(uuid,boolean,integer)') IS NOT NULL THEN
  RAISE EXCEPTION 'Research dashboard objects already exist; inspect before proceeding'; END IF;
END $$;
ALTER TABLE public.profiles ADD COLUMN research_label text CHECK(research_label IS NULL OR length(research_label)<=80);
CREATE TABLE public.profile_featured_theses (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.thesis_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 body jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<=20000),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX thesis_drafts_owner_recent ON public.thesis_drafts(user_id,updated_at DESC,id DESC);
CREATE TABLE public.research_collections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=280),
 is_public boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,title)
);
CREATE INDEX research_collections_owner_recent ON public.research_collections(user_id,created_at DESC,id DESC);
CREATE TABLE public.research_collection_items (
 collection_id uuid NOT NULL REFERENCES public.research_collections(id) ON DELETE CASCADE,
 thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(collection_id,thesis_id)
);
CREATE INDEX research_collection_items_thesis ON public.research_collection_items(thesis_id);

ALTER TABLE public.profile_featured_theses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.thesis_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.research_collection_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_featured_theses,public.thesis_drafts,public.research_collections,public.research_collection_items FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.profile_featured_theses,public.research_collections,public.research_collection_items TO anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.profile_featured_theses,public.thesis_drafts,public.research_collections TO authenticated;
GRANT INSERT,DELETE ON public.research_collection_items TO authenticated;

CREATE POLICY featured_public ON public.profile_featured_theses FOR SELECT TO anon,authenticated
 USING(EXISTS(SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND t.author_id=user_id AND NOT t.is_demo AND t.status IN ('published','resolved')));
CREATE POLICY featured_owner ON public.profile_featured_theses FOR ALL TO authenticated
 USING(user_id=(SELECT auth.uid())) WITH CHECK(user_id=(SELECT auth.uid()));
CREATE POLICY drafts_owner ON public.thesis_drafts FOR ALL TO authenticated
 USING(user_id=(SELECT auth.uid())) WITH CHECK(user_id=(SELECT auth.uid()));
CREATE POLICY collections_read ON public.research_collections FOR SELECT TO anon,authenticated
 USING(is_public OR user_id=(SELECT auth.uid()));
CREATE POLICY collections_owner ON public.research_collections FOR ALL TO authenticated
 USING(user_id=(SELECT auth.uid())) WITH CHECK(user_id=(SELECT auth.uid()));
CREATE POLICY collection_items_read ON public.research_collection_items FOR SELECT TO anon,authenticated
 USING(EXISTS(SELECT 1 FROM public.research_collections c WHERE c.id=collection_id AND (c.is_public OR c.user_id=(SELECT auth.uid())))
  AND EXISTS(SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND NOT t.is_demo AND t.status IN ('published','resolved')));
CREATE POLICY collection_items_insert ON public.research_collection_items FOR INSERT TO authenticated
 WITH CHECK(EXISTS(SELECT 1 FROM public.research_collections c WHERE c.id=collection_id AND c.user_id=(SELECT auth.uid()))
  AND EXISTS(SELECT 1 FROM public.theses t WHERE t.id=thesis_id AND NOT t.is_demo AND t.author_id IS NOT NULL AND t.status IN ('published','resolved')));
CREATE POLICY collection_items_delete ON public.research_collection_items FOR DELETE TO authenticated
 USING(EXISTS(SELECT 1 FROM public.research_collections c WHERE c.id=collection_id AND c.user_id=(SELECT auth.uid())));

CREATE FUNCTION thesis_analytics.research_touch() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.id,NEW.user_id,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.created_at)
 THEN RAISE EXCEPTION 'Research identity and creation time cannot change'; END IF;
 IF TG_OP='INSERT' THEN NEW.created_at:=now(); END IF;
 NEW.updated_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER drafts_touch BEFORE INSERT OR UPDATE ON public.thesis_drafts FOR EACH ROW EXECUTE FUNCTION thesis_analytics.research_touch();
CREATE TRIGGER collections_touch BEFORE INSERT OR UPDATE ON public.research_collections FOR EACH ROW EXECUTE FUNCTION thesis_analytics.research_touch();
CREATE FUNCTION thesis_analytics.featured_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'Featured owner cannot change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.theses WHERE id=NEW.thesis_id AND author_id=NEW.user_id AND NOT is_demo AND status IN ('published','resolved'))
 THEN RAISE EXCEPTION 'Feature one of your own published theses'; END IF;
 NEW.created_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER featured_guard BEFORE INSERT OR UPDATE ON public.profile_featured_theses FOR EACH ROW EXECUTE FUNCTION thesis_analytics.featured_guard();
REVOKE ALL ON FUNCTION thesis_analytics.research_touch(),thesis_analytics.featured_guard() FROM PUBLIC;

-- Definer access is needed only for aggregating the private viewer/vote relationships.
CREATE FUNCTION thesis_analytics.portfolio_metrics(_user_id uuid)
RETURNS TABLE(views bigint,agrees bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH records AS (SELECT id FROM public.theses WHERE author_id=_user_id AND NOT is_demo AND status IN ('published','resolved'))
 SELECT (SELECT count(*) FROM public.thesis_views v JOIN records t ON t.id=v.thesis_id),
 (SELECT count(*) FROM public.thesis_votes v JOIN records t ON t.id=v.thesis_id WHERE v.side='agree');
$$;
CREATE FUNCTION public.research_portfolio_metrics(_user_id uuid)
RETURNS TABLE(views bigint,agrees bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM thesis_analytics.portfolio_metrics(_user_id);
$$;
REVOKE ALL ON FUNCTION thesis_analytics.portfolio_metrics(uuid),public.research_portfolio_metrics(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION thesis_analytics.portfolio_metrics(uuid),public.research_portfolio_metrics(uuid) TO anon,authenticated;

-- Saved events exist only for the caller's own current bookmarks. Public events use real publication/update records.
CREATE FUNCTION public.research_activity(_user_id uuid,_include_private boolean DEFAULT false,_page integer DEFAULT 0)
RETURNS TABLE(event_id uuid,kind text,thesis_id uuid,slug text,headline text,occurred_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF _page<0 OR _page>10000 THEN RAISE EXCEPTION 'Invalid activity page'; END IF;
 IF _include_private AND auth.uid() IS DISTINCT FROM _user_id THEN RAISE EXCEPTION 'Private activity belongs to the account owner' USING ERRCODE='42501'; END IF;
 IF _include_private THEN
 RETURN QUERY
 WITH events AS (
 SELECT t.id,'published'::text,t.id AS tid,t.slug,t.headline,t.created_at AS at FROM public.theses t
 WHERE t.author_id=_user_id AND NOT t.is_demo AND t.status IN ('published','resolved')
 UNION ALL
 SELECT u.id,'updated'::text,t.id,t.slug,t.headline,u.created_at FROM public.thesis_updates u JOIN public.theses t ON t.id=u.thesis_id
 WHERE u.author_id=_user_id AND t.author_id=_user_id AND NOT t.is_demo AND t.status IN ('published','resolved')
 UNION ALL
 SELECT s.id,'saved'::text,t.id,t.slug,t.headline,s.created_at FROM public.saved_theses s JOIN public.theses t ON t.id=s.thesis_id
 WHERE _include_private AND s.user_id=_user_id AND s.user_id=auth.uid() AND NOT t.is_demo AND t.status IN ('published','resolved')
 ) SELECT * FROM events ORDER BY at DESC,id DESC LIMIT 21 OFFSET _page*20;
 ELSE
 RETURN QUERY
 WITH events AS (
 SELECT t.id,'published'::text,t.id AS tid,t.slug,t.headline,t.created_at AS at FROM public.theses t
 WHERE t.author_id=_user_id AND NOT t.is_demo AND t.status IN ('published','resolved')
 UNION ALL
 SELECT u.id,'updated'::text,t.id,t.slug,t.headline,u.created_at FROM public.thesis_updates u JOIN public.theses t ON t.id=u.thesis_id
 WHERE u.author_id=_user_id AND t.author_id=_user_id AND NOT t.is_demo AND t.status IN ('published','resolved')

 ) SELECT * FROM events ORDER BY at DESC,id DESC LIMIT 21 OFFSET _page*20;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.research_activity(uuid,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.research_activity(uuid,boolean,integer) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
