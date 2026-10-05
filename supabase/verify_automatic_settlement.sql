-- Read-only rollout checks. Does not print secrets.
SELECT (SELECT count(*) FROM public.theses) AS thesis_count,
 (SELECT count(*) FROM public.profiles) AS profile_count,
 to_regclass('thesis_private.settlement_jobs') IS NOT NULL AS queue_exists,
 to_regclass('public.thesis_settlement_evidence') IS NOT NULL AS evidence_exists,
 NOT has_function_privilege('anon','public.thesis_record_settlement(uuid,uuid,jsonb)','EXECUTE') AS anon_cannot_settle,
 NOT has_function_privilege('authenticated','public.thesis_record_settlement(uuid,uuid,jsonb)','EXECUTE') AS users_cannot_settle;
SELECT state,count(*) FROM thesis_private.settlement_jobs GROUP BY state;
-- After activating the scheduler:
SELECT jobname,schedule,active FROM cron.job WHERE jobname='thesis-automatic-settlement';
SELECT status,return_message,start_time,end_time FROM cron.job_run_details
 WHERE jobid IN (SELECT jobid FROM cron.job WHERE jobname='thesis-automatic-settlement') ORDER BY start_time DESC LIMIT 5;
