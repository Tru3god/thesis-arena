-- Private preparation only. No funds, public jobs, or fabricated escrow records.
BEGIN;
CREATE TABLE public.research_request_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('commission','bounty')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  brief text NOT NULL CHECK (char_length(btrim(brief)) BETWEEN 1 AND 6000),
  deliverables text NOT NULL CHECK (char_length(btrim(deliverables)) BETWEEN 1 AND 3000),
  judging_criteria text NOT NULL CHECK (char_length(btrim(judging_criteria)) BETWEEN 1 AND 3000),
  topic text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 80),
  budget_atomic bigint NOT NULL CHECK (budget_atomic BETWEEN 1000000 AND 1000000000000),
  winner_count integer NOT NULL DEFAULT 1 CHECK (winner_count BETWEEN 1 AND 50),
  deadline timestamptz NOT NULL,
  result_visibility text NOT NULL CHECK (result_visibility IN ('public','private')),
  status text NOT NULL DEFAULT 'draft' CHECK (status = 'draft'),
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT research_commission_one_researcher CHECK (kind <> 'commission' OR winner_count = 1)
);
CREATE INDEX research_request_drafts_owner_recent ON public.research_request_drafts (user_id, updated_at DESC, id DESC);
ALTER TABLE public.research_request_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_request_drafts FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.research_request_drafts TO authenticated;
GRANT INSERT (id,user_id,kind,title,brief,deliverables,judging_criteria,topic,budget_atomic,winner_count,deadline,result_visibility) ON public.research_request_drafts TO authenticated;
GRANT UPDATE (kind,title,brief,deliverables,judging_criteria,topic,budget_atomic,winner_count,deadline,result_visibility) ON public.research_request_drafts TO authenticated;
CREATE POLICY research_drafts_read ON public.research_request_drafts FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY research_drafts_create ON public.research_request_drafts FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY research_drafts_update ON public.research_request_drafts FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY research_drafts_delete ON public.research_request_drafts FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE FUNCTION public.guard_research_request_draft() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.user_id, NEW.created_at, NEW.status) IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.created_at, OLD.status) THEN
      RAISE EXCEPTION 'Research draft identity cannot change';
    END IF;
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := 1;
    NEW.created_at := now();
  END IF;
  IF NEW.deadline <= now() OR NEW.deadline > now() + interval '2 years' THEN
    RAISE EXCEPTION 'Choose a future deadline within two years';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_research_request_draft() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER research_request_draft_guard BEFORE INSERT OR UPDATE ON public.research_request_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_research_request_draft();
COMMIT;
