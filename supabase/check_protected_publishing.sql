SELECT
 to_regclass('public.research_access_types') IS NOT NULL AS access_foundation_exists,
 to_regclass('thesis_commerce.creator_subscriptions') IS NOT NULL AS memberships_exist,
 to_regclass('thesis_commerce.version_content') IS NOT NULL AS private_content_exists,
 to_regprocedure('thesis_commerce.can_read_version(uuid)') IS NOT NULL AS access_checker_exists,
 EXISTS(SELECT 1 FROM storage.buckets WHERE id='thesis-images' AND NOT public) AS images_private,
 EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='thesis_images_read_guard') AS image_guard_exists,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='access_type') AS publishing_not_yet_applied;
