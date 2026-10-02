CREATE OR REPLACE FUNCTION public.thesis_vote_totals(_thesis_ids uuid[])
RETURNS TABLE(thesis_id uuid, agree bigint, disagree bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.thesis_id, count(*) FILTER (WHERE v.side = 'agree'), count(*) FILTER (WHERE v.side = 'disagree')
  FROM public.thesis_votes v WHERE v.thesis_id = ANY(_thesis_ids) GROUP BY v.thesis_id
$$;
GRANT EXECUTE ON FUNCTION public.thesis_vote_totals(uuid[]) TO anon, authenticated;