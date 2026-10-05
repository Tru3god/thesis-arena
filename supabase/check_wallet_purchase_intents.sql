-- Inspection only. Run in the existing Lovable Cloud project before the migration.
SELECT
 to_regclass('public.profiles') IS NOT NULL AND to_regclass('public.research_versions') IS NOT NULL AND to_regclass('public.research_offers') IS NOT NULL AND to_regclass('public.research_entitlements') IS NOT NULL AS existing_research_foundation,
 to_regclass('thesis_commerce.approved_assets') IS NOT NULL AND to_regclass('thesis_commerce.escrow_deployments') IS NOT NULL AND to_regclass('thesis_commerce.escrow_receipts') IS NOT NULL AS existing_escrow_foundation,
 to_regprocedure('thesis_commerce.immutable_record()') IS NOT NULL AS immutable_record_helper,
 (SELECT count(*)=2 FROM information_schema.columns WHERE table_schema='auth' AND table_name='sessions' AND column_name IN ('id','user_id') AND data_type='uuid') AS auth_sessions_supported,
 NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='thesis_commerce' AND c.relname IN ('wallet_challenges','wallet_bindings','wallet_proofs','purchase_intents')) AS no_table_collisions,
 NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_commerce') AND p.proname IN ('require_wallet_session','begin_wallet_challenge','read_wallet_challenge','confirm_wallet_challenge','create_purchase_intent')) AS no_function_collisions;
