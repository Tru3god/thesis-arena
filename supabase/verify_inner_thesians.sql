SELECT
 (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.creator_subscription_plans'::regclass,'public.research_access_types'::regclass,'thesis_commerce.creator_subscriptions'::regclass,'thesis_commerce.subscription_periods'::regclass)) AS rls_enabled,
 NOT has_table_privilege('authenticated','thesis_commerce.creator_subscriptions','SELECT,INSERT,UPDATE,DELETE') AS memberships_private,
 NOT has_table_privilege('anon','thesis_commerce.subscription_periods','SELECT,INSERT,UPDATE,DELETE') AS periods_private,
 NOT has_table_privilege('authenticated','public.research_access_types','INSERT,UPDATE,DELETE') AS access_types_protected,
 has_function_privilege('anon','public.inner_thesians_count(uuid)','EXECUTE') AS public_counts,
 NOT has_function_privilege('anon','public.inner_thesians_list(uuid,integer)','EXECUTE') AS anonymous_list_denied,
 has_function_privilege('authenticated','public.cancel_creator_subscription(uuid)','EXECUTE') AS owner_cancel_available,
 NOT has_function_privilege('authenticated','thesis_commerce.subscription_period_guard()','EXECUTE') AS period_guard_private,
 EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='thesis_commerce' AND indexname='subscription_one_current') AS duplicate_membership_guard,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.research_entitlements'::regclass AND tgname='research_entitlement_type_guard') AS super_purchase_guard;
