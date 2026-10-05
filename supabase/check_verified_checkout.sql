-- Inspection only, before applying Step 2B.4.
SELECT
 to_regclass('thesis_commerce.purchase_intents') IS NOT NULL AND to_regclass('thesis_commerce.wallet_proofs') IS NOT NULL AS wallet_foundation_exists,
 to_regprocedure('thesis_commerce.settle_escrow_receipt(uuid,uuid,uuid,text,text,integer,text,text,text,text,text)') IS NOT NULL AS settlement_foundation_exists,
 NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='thesis_commerce' AND c.relname IN ('checkout_orders','checkout_authorizations','checkout_evidence','checkout_submissions','checkout_checks')) AS no_checkout_table_collisions,
 NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('checkout_context','checkout_wallet','save_checkout_order','save_checkout_authorization','settle_checkout','checkout_pending','save_checkout_submission','begin_checkout_check','create_research_listing')) AS no_checkout_function_collisions,
 NOT EXISTS(SELECT 1 FROM thesis_commerce.escrow_deployments WHERE ingestion_enabled) AS ingestion_still_disabled;
