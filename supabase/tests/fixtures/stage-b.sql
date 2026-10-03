-- Test fixture reconstructed from the user-exported Stage B catalogs.

-- This is NOT a production migration and contains no production records.

CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;

CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb DEFAULT '{}'::jsonb);

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

GRANT USAGE ON SCHEMA auth TO anon,authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated;

CREATE TABLE public.profiles (
  "id" uuid NOT NULL,
  "username" text NOT NULL,
  "display_name" text NOT NULL,
  "avatar_url" text,
  "bio" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.theses (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "slug" text NOT NULL,
  "author_id" uuid,
  "author_name" text NOT NULL DEFAULT ''::text,
  "author_handle" text NOT NULL DEFAULT ''::text,
  "asset" text NOT NULL,
  "ticker" text NOT NULL,
  "position" text NOT NULL,
  "headline" text NOT NULL,
  "reasoning" text NOT NULL,
  "conviction" integer NOT NULL,
  "horizon" text NOT NULL,
  "expires_at" timestamp with time zone,
  "target" text,
  "invalidation" text NOT NULL,
  "evidence" text[] NOT NULL DEFAULT '{}'::text[],
  "is_demo" boolean NOT NULL DEFAULT false,
  "resolved_at" timestamp with time zone,
  "resolution" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.thesis_updates (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "thesis_id" uuid NOT NULL,
  "author_id" uuid NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.thesis_comments (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "thesis_id" uuid NOT NULL,
  "author_id" uuid NOT NULL,
  "author_name" text NOT NULL DEFAULT ''::text,
  "author_handle" text NOT NULL DEFAULT ''::text,
  "body" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.thesis_votes (
  "thesis_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "side" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_bio_check" CHECK (((bio IS NULL) OR (char_length(bio) <= 280)));

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_display_name_check" CHECK (((char_length(display_name) >= 1) AND (char_length(display_name) <= 60)));

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_username_check" CHECK ((username ~ '^[a-z0-9_]{3,24}$'::text));

ALTER TABLE public.profiles ADD CONSTRAINT "profiles_username_key" UNIQUE (username);

ALTER TABLE public.theses ADD CONSTRAINT "theses_asset_check" CHECK (((char_length(asset) >= 1) AND (char_length(asset) <= 60)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_conviction_check" CHECK (((conviction >= 1) AND (conviction <= 10)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_evidence_check" CHECK ((cardinality(evidence) <= 5));

ALTER TABLE public.theses ADD CONSTRAINT "theses_headline_check" CHECK (((char_length(headline) >= 10) AND (char_length(headline) <= 160)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_invalidation_check" CHECK (((char_length(invalidation) >= 10) AND (char_length(invalidation) <= 1000)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_pkey" PRIMARY KEY (id);

ALTER TABLE public.theses ADD CONSTRAINT "theses_position_check" CHECK (("position" = ANY (ARRAY['Bullish'::text, 'Bearish'::text])));

ALTER TABLE public.theses ADD CONSTRAINT "theses_reasoning_check" CHECK (((char_length(reasoning) >= 40) AND (char_length(reasoning) <= 4000)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_slug_check" CHECK ((slug ~ '^[a-z0-9-]{3,80}$'::text));

ALTER TABLE public.theses ADD CONSTRAINT "theses_slug_key" UNIQUE (slug);

ALTER TABLE public.theses ADD CONSTRAINT "theses_target_check" CHECK (((target IS NULL) OR (char_length(target) <= 40)));

ALTER TABLE public.theses ADD CONSTRAINT "theses_ticker_check" CHECK ((ticker ~ '^[A-Z0-9]{1,10}$'::text));

ALTER TABLE public.thesis_comments ADD CONSTRAINT "thesis_comments_body_check" CHECK (((char_length(body) >= 1) AND (char_length(body) <= 1000)));

ALTER TABLE public.thesis_comments ADD CONSTRAINT "thesis_comments_pkey" PRIMARY KEY (id);

ALTER TABLE public.thesis_comments ADD CONSTRAINT "thesis_comments_thesis_id_fkey" FOREIGN KEY (thesis_id) REFERENCES theses(id);

ALTER TABLE public.thesis_updates ADD CONSTRAINT "thesis_updates_body_check" CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000)));

ALTER TABLE public.thesis_updates ADD CONSTRAINT "thesis_updates_pkey" PRIMARY KEY (id);

ALTER TABLE public.thesis_updates ADD CONSTRAINT "thesis_updates_thesis_id_fkey" FOREIGN KEY (thesis_id) REFERENCES theses(id);

ALTER TABLE public.thesis_votes ADD CONSTRAINT "thesis_votes_pkey" PRIMARY KEY (thesis_id, user_id);

ALTER TABLE public.thesis_votes ADD CONSTRAINT "thesis_votes_side_check" CHECK ((side = ANY (ARRAY['agree'::text, 'disagree'::text])));

ALTER TABLE public.thesis_votes ADD CONSTRAINT "thesis_votes_thesis_id_fkey" FOREIGN KEY (thesis_id) REFERENCES theses(id);

CREATE FUNCTION public.set_thesis_author() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public AS $$ DECLARE p record; BEGIN IF NEW.author_id IS NOT NULL THEN SELECT username,display_name INTO p FROM public.profiles WHERE id=NEW.author_id; IF NOT FOUND THEN RAISE EXCEPTION 'Create a profile before publishing'; END IF; NEW.author_name:=p.display_name; NEW.author_handle:=p.username; NEW.created_at:=now(); END IF; RETURN NEW; END $$;

CREATE FUNCTION public.set_comment_author() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public AS $$ DECLARE p record; BEGIN SELECT username,display_name INTO p FROM public.profiles WHERE id=NEW.author_id; IF NOT FOUND THEN RAISE EXCEPTION 'Create a profile before commenting'; END IF; NEW.author_name:=p.display_name; NEW.author_handle:=p.username; NEW.created_at:=now(); RETURN NEW; END $$;

CREATE FUNCTION public.thesis_vote_counts(_thesis_id uuid) RETURNS TABLE(agree bigint,disagree bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$ SELECT count(*) FILTER (WHERE side='agree'),count(*) FILTER (WHERE side='disagree') FROM public.thesis_votes WHERE thesis_id=_thesis_id $$;

CREATE FUNCTION public.thesis_vote_totals(_thesis_ids uuid[]) RETURNS TABLE(thesis_id uuid,agree bigint,disagree bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$ SELECT v.thesis_id,count(*) FILTER (WHERE v.side='agree'),count(*) FILTER (WHERE v.side='disagree') FROM public.thesis_votes v WHERE v.thesis_id=ANY(_thesis_ids) GROUP BY v.thesis_id $$;

CREATE FUNCTION public.protect_thesis_content() RETURNS trigger LANGUAGE plpgsql SET search_path TO public AS $$ BEGIN IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Published theses cannot be deleted'; END IF; IF (NEW."id",NEW."slug",NEW."author_id",NEW."author_name",NEW."author_handle",NEW."asset",NEW."ticker",NEW."position",NEW."headline",NEW."reasoning",NEW."conviction",NEW."horizon",NEW."expires_at",NEW."target",NEW."invalidation",NEW."evidence",NEW."is_demo",NEW."created_at") IS DISTINCT FROM (OLD."id",OLD."slug",OLD."author_id",OLD."author_name",OLD."author_handle",OLD."asset",OLD."ticker",OLD."position",OLD."headline",OLD."reasoning",OLD."conviction",OLD."horizon",OLD."expires_at",OLD."target",OLD."invalidation",OLD."evidence",OLD."is_demo",OLD."created_at") THEN RAISE EXCEPTION 'Original thesis content is immutable'; END IF; RETURN NEW; END $$;

CREATE TRIGGER theses_set_author BEFORE INSERT ON public.theses FOR EACH ROW EXECUTE FUNCTION set_thesis_author();

CREATE TRIGGER theses_immutable BEFORE DELETE OR UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION protect_thesis_content();

CREATE TRIGGER comments_set_author BEFORE INSERT ON public.thesis_comments FOR EACH ROW EXECUTE FUNCTION set_comment_author();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.theses ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.thesis_updates ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.thesis_comments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.thesis_votes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

CREATE POLICY "Users create own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));

CREATE POLICY "Profiles are public" ON public.profiles FOR SELECT TO anon,authenticated USING (true);

CREATE POLICY "Users publish own theses" ON public.theses FOR INSERT TO authenticated WITH CHECK (((auth.uid() = author_id) AND (is_demo = false) AND (resolved_at IS NULL) AND (resolution IS NULL)));

CREATE POLICY "Theses are public" ON public.theses FOR SELECT TO anon,authenticated USING (true);

CREATE POLICY "Authors append updates" ON public.thesis_updates FOR INSERT TO authenticated WITH CHECK (((auth.uid() = author_id) AND (EXISTS ( SELECT 1
 FROM theses t
 WHERE ((t.id = thesis_updates.thesis_id) AND (t.author_id = auth.uid()))))));

CREATE POLICY "Updates are public" ON public.thesis_updates FOR SELECT TO anon,authenticated USING (true);

CREATE POLICY "Users post own comments" ON public.thesis_comments FOR INSERT TO authenticated WITH CHECK ((auth.uid() = author_id));

CREATE POLICY "Comments are public" ON public.thesis_comments FOR SELECT TO anon,authenticated USING (true);

CREATE POLICY "Users remove own votes" ON public.thesis_votes FOR DELETE TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY "Users change own votes" ON public.thesis_votes FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users cast own votes" ON public.thesis_votes FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users see own votes" ON public.thesis_votes FOR SELECT TO authenticated USING ((auth.uid() = user_id));

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated;
