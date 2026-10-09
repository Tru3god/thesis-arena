SELECT
 to_regclass('public.profiles') IS NOT NULL AS profiles_exist,
 to_regclass('public.research_versions') IS NOT NULL AS versions_exist,
 to_regclass('public.research_entitlements') IS NOT NULL AS lifetime_access_exists,
 to_regclass('thesis_commerce.version_content') IS NOT NULL AS private_content_exists,
 to_regprocedure('thesis_commerce.create_version(uuid,uuid,text,text,text[])') IS NOT NULL AS edition_creation_exists,
 EXISTS(SELECT 1 FROM storage.buckets WHERE id='research-premium-images' AND NOT public) AS private_images_exist,
 to_regclass('public.creator_subscription_plans') IS NULL AS plans_not_yet_created,
 to_regclass('thesis_commerce.creator_subscriptions') IS NULL AS memberships_not_yet_created,
 to_regclass('public.research_access_types') IS NULL AS access_types_not_yet_created;
