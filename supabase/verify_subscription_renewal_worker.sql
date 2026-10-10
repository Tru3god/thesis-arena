SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_commerce.renewal_worker_control'::regclass) AS control_rls,
 NOT (SELECT enabled FROM thesis_commerce.renewal_worker_control WHERE singleton) AS charging_disabled,
 NOT has_table_privilege('service_role','thesis_commerce.renewal_worker_control','UPDATE') AS api_activation_denied,
 NOT has_table_privilege('service_role','thesis_commerce.subscription_renewal_attempts','INSERT') AS direct_attempt_insert_denied,
 NOT has_function_privilege('authenticated','public.claim_subscription_renewal(uuid)','EXECUTE') AS client_claim_denied,
 NOT has_function_privilege('anon','public.subscription_renewal_work()','EXECUTE') AS anonymous_queue_denied,
 NOT has_function_privilege('authenticated','public.settle_subscription_renewal(uuid,text,text,text,bigint)','EXECUTE') AS client_settlement_denied,
 has_function_privilege('service_role','public.claim_subscription_renewal(uuid)','EXECUTE') AS backend_claim_available,
 has_function_privilege('service_role','public.settle_subscription_renewal(uuid,text,text,text,bigint)','EXECUTE') AS backend_settlement_available,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='thesis_commerce.creator_subscriptions'::regclass AND tgname='stop_cancelled_subscription_renewal' AND tgenabled='O') AS cancellation_hook_enabled,
 EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='thesis_commerce' AND tablename='subscription_renewal_attempts' AND indexdef LIKE '%UNIQUE%agreement_id, period_start%') AS one_attempt_per_period,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='thesis_commerce' AND table_name IN ('subscription_renewal_attempts','renewal_worker_control') AND column_name IN ('private_key','seed_phrase','authorization_key','access_token')) AS no_secret_columns;
