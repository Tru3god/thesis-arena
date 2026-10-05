-- Inspection only. All booleans should be true for this inactive foundation stage.
WITH tables AS (
 SELECT c.oid,c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='thesis_commerce' AND c.relname IN ('wallet_challenges','wallet_bindings','wallet_proofs','purchase_intents')
), functions AS (
 SELECT p.oid,p.proname,p.prosecdef,p.proconfig,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('require_wallet_session','begin_wallet_challenge','read_wallet_challenge','confirm_wallet_challenge','create_purchase_intent')
)
SELECT
 (SELECT count(*)=4 AND bool_and(relrowsecurity) FROM tables) AS private_tables_have_rls,
 (SELECT count(*)=4 AND bool_and(NOT has_table_privilege(r.role,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) FROM tables t CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(role) WHERE r.role='anon')
 AND (SELECT bool_and(NOT has_table_privilege(r.role,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) FROM tables t CROSS JOIN (VALUES('authenticated'),('service_role')) r(role)) AS direct_table_access_denied,
 (SELECT count(*)=4 FROM pg_trigger tr JOIN tables t ON t.oid=tr.tgrelid WHERE NOT tr.tgisinternal AND tr.tgname='immutable' AND tr.tgenabled='O' AND tr.tgfoid='thesis_commerce.immutable_record()'::regprocedure) AS immutable_triggers_present,
 (SELECT count(*)=9 AND bool_and(NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')) FROM functions) AS rpc_access_denied_to_browsers,
 (SELECT count(*)=8 AND bool_and(has_function_privilege('service_role',oid,'EXECUTE')) FROM functions WHERE proname<>'require_wallet_session') AS backend_rpc_access,
 (SELECT count(*)=1 AND bool_and(NOT has_function_privilege('service_role',oid,'EXECUTE')) FROM functions WHERE proname='require_wallet_session') AS session_helper_not_exposed,
 (SELECT count(*)=9 AND bool_and(COALESCE(proconfig @> ARRAY['search_path=""'],false) AND prosecdef=(nspname='thesis_commerce')) FROM functions) AS hardened_function_search_paths,
 (SELECT count(*)=2 FROM pg_constraint WHERE conrelid='thesis_commerce.wallet_bindings'::regclass AND contype='u') AS wallet_ownership_unique,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='thesis_commerce.wallet_challenges'::regclass AND contype='u') AS challenge_nonce_unique,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='thesis_commerce.wallet_proofs'::regclass AND contype='p') AS challenge_consumption_unique,
 (SELECT count(*)=8 FROM pg_constraint WHERE conrelid='thesis_commerce.purchase_intents'::regclass AND contype='f') AS purchase_intent_foreign_keys,
 NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments WHERE ingestion_enabled) AS payment_ingestion_still_disabled;
