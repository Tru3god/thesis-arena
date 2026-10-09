SELECT
 to_regclass('thesis_commerce.subscription_renewal_agreements') IS NOT NULL AS foundation_present,
 to_regprocedure('thesis_commerce.require_wallet_session(uuid,uuid)') IS NOT NULL AS session_guard_present,
 to_regclass('public.user_embedded_wallets') IS NOT NULL AS wallet_metadata_present,
 to_regclass('public.research_payments') IS NOT NULL AS checkout_present,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='thesis_commerce' AND table_name='subscription_renewal_agreements' AND column_name='consent_state') AS consent_not_installed,
 to_regprocedure('public.prepare_subscription_renewal_consent(uuid,uuid,uuid,uuid,text,text,text)') IS NULL AS consent_rpcs_not_installed;
