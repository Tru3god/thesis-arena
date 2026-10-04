-- Administrative SQL only: choose an independent person's existing username.
-- Never put membership management or a service-role key in frontend code.
-- Replace the placeholder before running in THESIS's Lovable Cloud SQL editor.
DO $$ DECLARE reviewer_username text := 'REPLACE_WITH_REVIEWER_USERNAME'; reviewer_id uuid; BEGIN
 IF reviewer_username='REPLACE_WITH_REVIEWER_USERNAME' THEN RAISE EXCEPTION 'Choose an independent reviewer username first'; END IF;
 SELECT id INTO reviewer_id FROM public.profiles WHERE username=reviewer_username;
 IF reviewer_id IS NULL THEN RAISE EXCEPTION 'No public profile exists with that username'; END IF;
 INSERT INTO thesis_private.resolution_reviewers(user_id) VALUES(reviewer_id) ON CONFLICT(user_id) DO NOTHING;
END $$;
-- Revocation, when needed, is an administrator-only DELETE from the private
-- membership table. Completed public audit records remain intact.
