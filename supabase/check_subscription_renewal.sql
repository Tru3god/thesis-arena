SELECT
 to_regclass('public.research_payments') IS NOT NULL AS checkout_exists,
 to_regclass('thesis_commerce.creator_subscriptions') IS NOT NULL AS subscriptions_exist,
 to_regclass('thesis_commerce.subscription_periods') IS NOT NULL AS paid_periods_exist,
 to_regprocedure('public.cancel_creator_subscription(uuid)') IS NOT NULL AS cancellation_exists,
 to_regclass('thesis_commerce.subscription_renewal_agreements') IS NULL AS agreements_not_yet_created,
 to_regclass('thesis_commerce.subscription_renewal_attempts') IS NULL AS attempts_not_yet_created;
