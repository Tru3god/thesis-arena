
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  avatar_url text,
  bio text CHECK (bio IS NULL OR char_length(bio) <= 280),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.profiles TO anon;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Profiles are public" ON public.profiles FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Users create own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE TABLE public.theses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,80}$'),
  author_id uuid,
  author_name text NOT NULL DEFAULT '',
  author_handle text NOT NULL DEFAULT '',
  asset text NOT NULL CHECK (char_length(asset) BETWEEN 1 AND 60),
  ticker text NOT NULL CHECK (ticker ~ '^[A-Z0-9]{1,10}$'),
  position text NOT NULL CHECK (position IN ('Bullish','Bearish')),
  headline text NOT NULL CHECK (char_length(headline) BETWEEN 10 AND 160),
  reasoning text NOT NULL CHECK (char_length(reasoning) BETWEEN 40 AND 4000),
  conviction int NOT NULL CHECK (conviction BETWEEN 1 AND 10),
  horizon text NOT NULL,
  expires_at timestamptz,
  target text CHECK (target IS NULL OR char_length(target) <= 40),
  invalidation text NOT NULL CHECK (char_length(invalidation) BETWEEN 10 AND 1000),
  evidence text[] NOT NULL DEFAULT '{}' CHECK (cardinality(evidence) <= 5),
  is_demo boolean NOT NULL DEFAULT false,
  resolved_at timestamptz,
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX theses_ticker_idx ON public.theses (ticker, created_at DESC);
GRANT SELECT ON public.theses TO anon;
GRANT SELECT, INSERT ON public.theses TO authenticated;
GRANT ALL ON public.theses TO service_role;
ALTER TABLE public.theses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Theses are public" ON public.theses FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Users publish own theses" ON public.theses FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = author_id AND is_demo = false AND resolved_at IS NULL AND resolution IS NULL);

-- Fill author fields from profile and lock publication timestamp
CREATE OR REPLACE FUNCTION public.set_thesis_author()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record;
BEGIN
  IF NEW.author_id IS NOT NULL THEN
    SELECT username, display_name INTO p FROM public.profiles WHERE id = NEW.author_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Create a profile before publishing'; END IF;
    NEW.author_name := p.display_name; NEW.author_handle := p.username;
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER theses_set_author BEFORE INSERT ON public.theses FOR EACH ROW EXECUTE FUNCTION public.set_thesis_author();

-- Original content is immutable for everyone, including admins
CREATE OR REPLACE FUNCTION public.protect_thesis_content()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Published theses cannot be deleted'; END IF;
  IF (NEW.id, NEW.slug, NEW.author_id, NEW.author_name, NEW.author_handle, NEW.asset, NEW.ticker, NEW.position, NEW.headline, NEW.reasoning, NEW.conviction, NEW.horizon, NEW.expires_at, NEW.target, NEW.invalidation, NEW.evidence, NEW.is_demo, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.slug, OLD.author_id, OLD.author_name, OLD.author_handle, OLD.asset, OLD.ticker, OLD.position, OLD.headline, OLD.reasoning, OLD.conviction, OLD.horizon, OLD.expires_at, OLD.target, OLD.invalidation, OLD.evidence, OLD.is_demo, OLD.created_at) THEN
    RAISE EXCEPTION 'Original thesis content is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER theses_immutable BEFORE UPDATE OR DELETE ON public.theses FOR EACH ROW EXECUTE FUNCTION public.protect_thesis_content();

CREATE TABLE public.thesis_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id uuid NOT NULL REFERENCES public.theses(id),
  author_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX thesis_updates_thesis_idx ON public.thesis_updates (thesis_id, created_at);
GRANT SELECT ON public.thesis_updates TO anon;
GRANT SELECT, INSERT ON public.thesis_updates TO authenticated;
GRANT ALL ON public.thesis_updates TO service_role;
ALTER TABLE public.thesis_updates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Updates are public" ON public.thesis_updates FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Authors append updates" ON public.thesis_updates FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = author_id AND EXISTS (SELECT 1 FROM public.theses t WHERE t.id = thesis_id AND t.author_id = auth.uid()));

CREATE TABLE public.thesis_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id uuid NOT NULL REFERENCES public.theses(id),
  author_id uuid NOT NULL,
  author_name text NOT NULL DEFAULT '',
  author_handle text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX thesis_comments_thesis_idx ON public.thesis_comments (thesis_id, created_at);
GRANT SELECT ON public.thesis_comments TO anon;
GRANT SELECT, INSERT ON public.thesis_comments TO authenticated;
GRANT ALL ON public.thesis_comments TO service_role;
ALTER TABLE public.thesis_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Comments are public" ON public.thesis_comments FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Users post own comments" ON public.thesis_comments FOR INSERT TO authenticated WITH CHECK (auth.uid() = author_id);

CREATE OR REPLACE FUNCTION public.set_comment_author()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record;
BEGIN
  SELECT username, display_name INTO p FROM public.profiles WHERE id = NEW.author_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Create a profile before commenting'; END IF;
  NEW.author_name := p.display_name; NEW.author_handle := p.username; NEW.created_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER comments_set_author BEFORE INSERT ON public.thesis_comments FOR EACH ROW EXECUTE FUNCTION public.set_comment_author();

CREATE TABLE public.thesis_votes (
  thesis_id uuid NOT NULL REFERENCES public.theses(id),
  user_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('agree','disagree')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thesis_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.thesis_votes TO authenticated;
GRANT ALL ON public.thesis_votes TO service_role;
ALTER TABLE public.thesis_votes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own votes" ON public.thesis_votes FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users cast own votes" ON public.thesis_votes FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users change own votes" ON public.thesis_votes FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users remove own votes" ON public.thesis_votes FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.thesis_vote_counts(_thesis_id uuid)
RETURNS TABLE(agree bigint, disagree bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) FILTER (WHERE side = 'agree'), count(*) FILTER (WHERE side = 'disagree')
  FROM public.thesis_votes WHERE thesis_id = _thesis_id
$$;
GRANT EXECUTE ON FUNCTION public.thesis_vote_counts(uuid) TO anon, authenticated;

INSERT INTO public.theses (slug, author_name, author_handle, asset, ticker, position, headline, reasoning, conviction, horizon, expires_at, target, invalidation, evidence, is_demo, created_at) VALUES
('bitcoin-monetary-premium','Maya Chen','mayach','Bitcoin','BTC','Bullish','Bitcoin is becoming the default reserve asset for the internet.','The interesting shift isn’t a single price catalyst. It’s the slow normalization of holding a scarce, globally transferable asset on balance sheets. Institutional access keeps improving while the supply schedule stays unchanged. I expect that asymmetry to matter more over a multi-year horizon than any single cycle narrative.',8,'2–3 years','2029-09-18T10:30:00Z',NULL,'Sustained decline in network security or meaningful erosion of Bitcoin’s monetary credibility.',ARRAY['https://bitcoin.org/bitcoin.pdf'],true,'2026-09-18T10:30:00Z'),
('ethereum-l2-fees','Noah Okafor','noahresearch','Ethereum','ETH','Bearish','The L2 success story may not translate into ETH value capture.','Scaling has made Ethereum substantially more useful, but lower transaction fees also raise a difficult question: how much of that activity accrues to the base asset? I’m watching the relationship between growing rollup activity and actual ETH demand rather than assuming adoption automatically means appreciation.',7,'12 months','2027-09-12T14:00:00Z',NULL,'Consistent growth in base-layer fee revenue and ETH burn as rollup usage expands.',ARRAY['https://eips.ethereum.org/EIPS/eip-4844'],true,'2026-09-12T14:00:00Z'),
('solana-consumer-apps','Ari Patel','aripatel','Solana','SOL','Bullish','The next crypto breakout will look like a consumer app, not a protocol.','Low-friction payments and fast settlement make consumer experiences feel less like “using crypto.” If a breakout app retains people for the product rather than speculation, the network underneath could benefit. The signal I care about is recurring use outside trading.',6,'18 months','2028-03-04T09:15:00Z',NULL,'Consumer usage remains concentrated in speculative trading with no durable non-financial retention.','{}',true,'2026-09-04T09:15:00Z'),
('chainlink-oracles','Elena Rivers','elenar','Chainlink','LINK','Bullish','Reliable data is still the least glamorous crypto moat.','As on-chain finance grows, dependable external data becomes more important, not less. The thesis depends on real usage translating into sustainable demand rather than partnerships alone. I’m tracking integrations that actually reach production.',7,'2 years','2028-08-28T16:45:00Z',NULL,'Production integrations fail to grow or competing oracle networks win the majority of critical volume.','{}',true,'2026-08-28T16:45:00Z'),
('bitcoin-cycle-skeptic','Noah Okafor','noahresearch','Bitcoin','BTC','Bearish','The four-year cycle is a story, not a law of nature.','Halvings cut new supply, but most demand now comes from ETFs and treasuries whose flows depend on rates and liquidity. Treating the halving as a guaranteed catalyst ignores how much the buyer base has changed. I expect macro conditions to dominate the next eighteen months.',5,'18 months','2028-03-20T12:00:00Z',NULL,'A clear post-halving rally that holds even while global liquidity tightens.','{}',true,'2026-09-20T12:00:00Z');
