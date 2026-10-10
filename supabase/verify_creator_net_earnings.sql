SELECT
 to_regprocedure('public.my_creator_earnings(text,integer)') IS NOT NULL AS earnings_exists,
 NOT has_function_privilege('anon','public.my_creator_earnings(text,integer)','EXECUTE') AS anonymous_denied,
 NOT has_function_privilege('service_role','public.my_creator_earnings(text,integer)','EXECUTE') AS service_role_denied,
 has_function_privilege('authenticated','public.my_creator_earnings(text,integer)','EXECUTE') AS owner_rpc_available,
 NOT (SELECT prosecdef FROM pg_proc WHERE oid='public.my_creator_earnings(text,integer)'::regprocedure) AS public_wrapper_invoker,
 NOT has_table_privilege('authenticated','thesis_commerce.subscription_renewal_attempts','SELECT') AS private_renewals_not_exposed;
