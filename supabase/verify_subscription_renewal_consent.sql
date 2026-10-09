SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_commerce.subscription_renewal_agreements'::regclass) AS agreements_rls,
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_commerce.subscription_renewal_attempts'::regclass) AS attempts_rls,
 NOT has_table_privilege('service_role','thesis_commerce.subscription_renewal_attempts','INSERT') AS direct_charge_execution_denied,
 NOT has_table_privilege('authenticated','thesis_commerce.subscription_renewal_agreements','UPDATE') AS client_record_writes_denied,
 NOT has_function_privilege('authenticated','public.confirm_subscription_renewal_consent(uuid,uuid,uuid)','EXECUTE') AS client_confirmation_denied,
 NOT has_function_privilege('anon','public.prepare_subscription_renewal_consent(uuid,uuid,uuid,uuid,text,text,text)','EXECUTE') AS anonymous_prepare_denied,
 has_function_privilege('service_role','public.prepare_subscription_renewal_consent(uuid,uuid,uuid,uuid,text,text,text)','EXECUTE') AS backend_prepare_available,
 has_function_privilege('service_role','public.mark_subscription_renewal_revoked(uuid,uuid,uuid,text)','EXECUTE') AS backend_revocation_available,
 has_function_privilege('authenticated','public.my_subscription_renewal_status(uuid)','EXECUTE') AS own_status_available,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='thesis_commerce.creator_subscriptions'::regclass AND tgname='stop_cancelled_subscription_renewal' AND tgenabled='O') AS cancellation_hook_enabled,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='thesis_commerce' AND table_name='subscription_renewal_agreements' AND column_name IN ('private_key','seed_phrase','authorization_key','access_token')) AS no_secret_columns;
