SELECT
 to_regclass('thesis_commerce.subscription_renewal_agreements') IS NOT NULL AS agreements_exist,
 to_regclass('thesis_commerce.subscription_renewal_attempts') IS NOT NULL AS attempts_exist,
 to_regprocedure('public.confirm_subscription_renewal_consent(uuid,uuid,uuid)') IS NOT NULL AS consent_exists,
 to_regclass('thesis_commerce.subscription_periods') IS NOT NULL AS paid_periods_exist,
 to_regclass('thesis_commerce.renewal_worker_control') IS NULL AS worker_not_installed,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='thesis_commerce' AND table_name='subscription_renewal_attempts' AND column_name='submission_started_at') AS submission_columns_not_installed;
