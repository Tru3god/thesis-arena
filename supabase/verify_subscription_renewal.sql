SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_commerce.subscription_renewal_agreements'::regclass) AS agreements_rls,
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_commerce.subscription_renewal_attempts'::regclass) AS attempts_rls,
 NOT has_table_privilege('authenticated','thesis_commerce.subscription_renewal_agreements','INSERT') AS client_authorization_denied,
 NOT has_table_privilege('service_role','thesis_commerce.subscription_renewal_agreements','UPDATE') AS backend_activation_denied,
 NOT has_table_privilege('service_role','thesis_commerce.subscription_renewal_attempts','INSERT') AS charge_execution_denied,
 NOT has_function_privilege('anon','public.my_subscription_renewal_status(uuid)','EXECUTE') AS anonymous_status_denied,
 has_function_privilege('authenticated','public.my_subscription_renewal_status(uuid)','EXECUTE') AS own_status_available,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='thesis_commerce.creator_subscriptions'::regclass AND tgname='stop_cancelled_subscription_renewal' AND tgenabled='O') AS cancellation_hook_enabled;
