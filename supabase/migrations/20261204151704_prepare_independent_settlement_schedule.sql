BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
DO $setup$
DECLARE settlement_job bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='thesis_settlement_job_secret') THEN RAISE EXCEPTION 'Settlement secret must be provisioned in Vault first'; END IF;
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='thesis-automatic-settlement') THEN RAISE EXCEPTION 'Inspect the existing settlement schedule instead of replacing it'; END IF;
 settlement_job := cron.schedule('thesis-automatic-settlement','*/5 * * * *',$job$
 SELECT net.http_post(
 url:='https://srjausujcfoyoxypgbaj.supabase.co/functions/v1/automatic-settlement',
 headers:=jsonb_build_object('Content-Type','application/json','x-thesis-job-secret',
 (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='thesis_settlement_job_secret')),
 body:='{}'::jsonb,timeout_milliseconds:=90000);
 $job$);
 PERFORM cron.alter_job(settlement_job,active:=false);
END $setup$;
COMMIT;
