-- Inspection only; all booleans true before deployment/activation.
WITH tables AS (
 SELECT c.oid,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='thesis_commerce' AND c.relname IN ('checkout_orders','checkout_authorizations','checkout_evidence','checkout_submissions','checkout_checks')
), functions AS (
 SELECT p.oid,p.prosecdef,p.proconfig,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('checkout_context','checkout_wallet','save_checkout_order','save_checkout_authorization','settle_checkout','checkout_pending','save_checkout_submission','begin_checkout_check')
)
SELECT
 (SELECT count(*)=5 AND bool_and(relrowsecurity) FROM tables) AS private_checkout_rls,
 (SELECT count(*)=15 AND bool_and(NOT has_table_privilege(r.role,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) FROM tables t CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(role)) AS direct_checkout_access_denied,
 (SELECT count(*)=5 FROM pg_trigger g JOIN tables t ON t.oid=g.tgrelid WHERE g.tgname='immutable' AND NOT g.tgisinternal AND g.tgenabled='O' AND g.tgfoid='thesis_commerce.immutable_record()'::regprocedure) AS checkout_records_immutable,
 (SELECT count(*)=16 AND bool_and(has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')) FROM functions) AS checkout_rpc_backend_only,
 (SELECT count(*)=16 AND bool_and(COALESCE(proconfig @> ARRAY['search_path=""'],false) AND prosecdef=(nspname='thesis_commerce')) FROM functions) AS checkout_functions_hardened,
 has_function_privilege('authenticated','public.create_research_listing(uuid,uuid,uuid,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('anon','public.create_research_listing(uuid,uuid,uuid,text,text,text,text)','EXECUTE') AS creator_listing_authenticated,
 (SELECT count(*)=2 FROM pg_constraint WHERE conrelid='thesis_commerce.checkout_evidence'::regclass AND contype='u') AS evidence_and_transaction_unique,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='thesis_commerce.checkout_submissions'::regclass AND contype='f' AND confrelid='thesis_commerce.checkout_authorizations'::regclass) AS submissions_require_authorization,
 NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments WHERE ingestion_enabled) AS ingestion_still_disabled;
