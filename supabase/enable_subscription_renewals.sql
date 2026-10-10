-- RUN ONLY AFTER reviewing the rollout guide and testing the deployed job with both gates off.
-- Replace both placeholders locally. Never put the job secret in a GitHub commit or chat.
BEGIN;
DO $$
DECLARE endpoint text:='https://YOUR-PUBLISHED-THESIS-DOMAIN/api/subscription-renewals';
 job_secret text:='REPLACE_WITH_THE_SAME_THESIS_RENEWAL_JOB_SECRET';
BEGIN
 IF endpoint LIKE '%YOUR-PUBLISHED%' OR job_secret LIKE 'REPLACE_%' THEN RAISE EXCEPTION 'Replace both placeholders before running'; END IF;
 IF endpoint !~ '^https://[a-zA-Z0-9.-]+/api/subscription-renewals$' OR length(job_secret)<32 THEN RAISE EXCEPTION 'Public HTTPS URL and a 32+ character job secret required'; END IF;
 IF to_regclass('cron.job') IS NULL OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL OR to_regclass('vault.secrets') IS NULL THEN RAISE EXCEPTION 'Enable pg_cron, pg_net and Vault first'; END IF;
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='thesis-subscription-renewals') OR EXISTS(SELECT 1 FROM vault.secrets WHERE name IN ('thesis_renewal_job_url','thesis_renewal_job_secret')) THEN RAISE EXCEPTION 'Renewal schedule/secrets already exist; inspect them instead of overwriting'; END IF;
 PERFORM vault.create_secret(endpoint,'thesis_renewal_job_url');
 PERFORM vault.create_secret(job_secret,'thesis_renewal_job_secret');
 PERFORM cron.schedule('thesis-subscription-renewals','*/5 * * * *',$job$
 SELECT net.http_post(
  url:=(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='thesis_renewal_job_url'),
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='thesis_renewal_job_secret')),
  body:='{}'::jsonb,timeout_milliseconds:=120000);
 $job$);
 -- Last step, in the same transaction. The separate Cloud gate must also be true.
 UPDATE thesis_commerce.renewal_worker_control SET enabled=true WHERE singleton;
END $$;
COMMIT;
