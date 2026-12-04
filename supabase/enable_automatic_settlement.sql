-- Run ONLY in independent production project srjausujcfoyoxypgbaj after deploying the Edge Function.
-- Replace the placeholder with the SAME strong secret set on the Edge Function.
-- Never use a VITE_ secret or put a service-role credential in this script.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
DO $$
DECLARE job_secret text := 'REPLACE_WITH_YOUR_THESIS_SETTLEMENT_JOB_SECRET';
BEGIN
 IF job_secret LIKE 'REPLACE_%' OR length(job_secret)<32 THEN RAISE EXCEPTION 'Replace the placeholder with the Edge Function job secret first'; END IF;
 IF EXISTS (SELECT 1 FROM vault.secrets WHERE name='thesis_settlement_job_secret') THEN
  RAISE EXCEPTION 'A settlement secret already exists; inspect it instead of overwriting it'; END IF;
 IF EXISTS (SELECT 1 FROM cron.job WHERE jobname='thesis-automatic-settlement') THEN
  RAISE EXCEPTION 'A settlement schedule already exists; inspect it instead of duplicating it'; END IF;
 PERFORM vault.create_secret(job_secret,'thesis_settlement_job_secret');
 PERFORM cron.schedule('thesis-automatic-settlement','*/5 * * * *', $job$
 SELECT net.http_post(
  url:='https://srjausujcfoyoxypgbaj.supabase.co/functions/v1/automatic-settlement',
  headers:=jsonb_build_object('Content-Type','application/json','x-thesis-job-secret',
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='thesis_settlement_job_secret')),
  body:='{}'::jsonb,timeout_milliseconds:=90000);
 $job$);
END $$;

