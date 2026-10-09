SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.research_payments'::regclass) AS receipts_rls,
 NOT has_table_privilege('authenticated','public.research_payments','INSERT') AS client_insert_denied,
 NOT has_table_privilege('authenticated','public.research_payments','UPDATE') AS client_update_denied,
 NOT has_table_privilege('service_role','public.research_payments','INSERT') AS direct_backend_insert_denied,
 NOT has_function_privilege('authenticated','public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint)','EXECUTE') AS client_settlement_denied,
 NOT has_function_privilege('anon','public.my_creator_membership(uuid)','EXECUTE') AS anonymous_membership_denied,
 has_function_privilege('service_role','public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint)','EXECUTE') AS verified_backend_settlement,
 has_function_privilege('authenticated','public.my_creator_membership(uuid)','EXECUTE') AS own_membership_read;
