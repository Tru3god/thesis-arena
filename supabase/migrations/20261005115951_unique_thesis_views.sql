-- Additive analytics. Run after the existing Stage B architecture migrations.
-- Intentionally fail on name collisions: inspect an existing implementation, never replace it.
BEGIN;
DO $$ BEGIN
  IF to_regclass('public.thesis_views') IS NOT NULL
    OR to_regnamespace('thesis_analytics') IS NOT NULL
    OR to_regprocedure('public.record_thesis_view(uuid,uuid)') IS NOT NULL
    OR to_regprocedure('public.thesis_view_totals(uuid[])') IS NOT NULL THEN
    RAISE EXCEPTION 'View analytics objects already exist; inspect them before applying this migration';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='status') THEN
    RAISE EXCEPTION 'Apply the existing THESIS architecture migration first';
  END IF;
END $$;

CREATE SCHEMA thesis_analytics;
REVOKE ALL ON SCHEMA thesis_analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA thesis_analytics TO anon, authenticated;

CREATE TABLE public.thesis_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id uuid NOT NULL REFERENCES public.theses(id) ON DELETE RESTRICT,
  viewer_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT thesis_views_unique_viewer UNIQUE(thesis_id, viewer_id)
);
-- The unique index supports per-thesis counts. This index bounds per-viewer rate checks.
CREATE INDEX thesis_views_viewer_recent ON public.thesis_views(viewer_id, created_at DESC);
ALTER TABLE public.thesis_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thesis_views FROM PUBLIC, anon, authenticated;
-- No public row policies: neither viewer IDs nor timestamps can be read or altered.

-- Privilege elevation is limited to these helpers in an UNEXPOSED schema.
-- Neither the table nor internal schema should be added to the public Data API schemas.
CREATE FUNCTION thesis_analytics.record_view(_thesis_id uuid, _viewer_id uuid)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  viewer uuid;
BEGIN
  IF actor IS NOT NULL THEN
    IF _viewer_id IS NOT NULL AND _viewer_id <> actor THEN
      RAISE EXCEPTION 'Viewer must match the authenticated account' USING ERRCODE='42501';
    END IF;
    viewer := actor;
  ELSE
    -- Anonymous IDs are random v4 UUIDs, not auth user IDs. They are best-effort browser IDs.
    IF _viewer_id IS NULL OR _viewer_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR EXISTS (SELECT 1 FROM auth.users WHERE id=_viewer_id) THEN
      RAISE EXCEPTION 'A valid anonymous viewer ID is required' USING ERRCODE='22023';
    END IF;
    viewer := _viewer_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.theses WHERE id=_thesis_id AND NOT is_demo
    AND author_id IS NOT NULL AND status IN ('published','resolved')) THEN
    RAISE EXCEPTION 'Published thesis not found' USING ERRCODE='22023';
  END IF;
  -- Serialize a viewer's distinct opens, including competing tabs, before checking the limit.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(viewer::text, 7391));
  IF NOT EXISTS (SELECT 1 FROM public.thesis_views WHERE thesis_id=_thesis_id AND viewer_id=viewer) THEN
    IF (SELECT count(*) FROM public.thesis_views WHERE viewer_id=viewer
      AND created_at > now() - interval '1 minute') >= 30 THEN
      RAISE EXCEPTION 'View recording rate limit reached' USING ERRCODE='P0001';
    END IF;
    INSERT INTO public.thesis_views(thesis_id,viewer_id) VALUES(_thesis_id,viewer)
      ON CONFLICT (thesis_id,viewer_id) DO NOTHING;
  END IF;
  RETURN (SELECT count(*) FROM public.thesis_views WHERE thesis_id=_thesis_id);
END $$;

CREATE FUNCTION thesis_analytics.view_totals(_thesis_ids uuid[])
RETURNS TABLE(thesis_id uuid, views bigint) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _thesis_ids IS NULL OR cardinality(_thesis_ids) > 100 THEN
    RAISE EXCEPTION 'Supply at most 100 thesis IDs' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT t.id, count(v.id)
    FROM public.theses t LEFT JOIN public.thesis_views v ON v.thesis_id=t.id
    WHERE t.id=ANY(_thesis_ids) AND NOT t.is_demo AND t.author_id IS NOT NULL
      AND t.status IN ('published','resolved')
    GROUP BY t.id;
END $$;

CREATE FUNCTION public.record_thesis_view(_thesis_id uuid, _viewer_id uuid DEFAULT NULL)
RETURNS bigint LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT thesis_analytics.record_view(_thesis_id,_viewer_id)
$$;
CREATE FUNCTION public.thesis_view_totals(_thesis_ids uuid[])
RETURNS TABLE(thesis_id uuid, views bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM thesis_analytics.view_totals(_thesis_ids)
$$;
REVOKE ALL ON FUNCTION thesis_analytics.record_view(uuid,uuid), thesis_analytics.view_totals(uuid[]),
  public.record_thesis_view(uuid,uuid), public.thesis_view_totals(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION thesis_analytics.record_view(uuid,uuid), thesis_analytics.view_totals(uuid[]),
  public.record_thesis_view(uuid,uuid), public.thesis_view_totals(uuid[]) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
