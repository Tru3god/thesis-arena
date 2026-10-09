SELECT
 to_regclass('public.research_payments') IS NULL AS new_receipts_absent,
 to_regclass('public.user_embedded_wallets') IS NOT NULL AS embedded_wallets_exist,
 to_regclass('public.research_entitlements') IS NOT NULL AS lifetime_access_exists,
 to_regclass('thesis_commerce.subscription_periods') IS NOT NULL AS paid_periods_exist,
 to_regprocedure('public.read_protected_thesis(uuid)') IS NOT NULL AS protected_publishing_exists,
 to_regprocedure('thesis_commerce.require_wallet_session(uuid,uuid)') IS NOT NULL AS session_guard_exists;
