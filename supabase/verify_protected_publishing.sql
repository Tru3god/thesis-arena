SELECT
 EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='theses' AND column_name='access_type') AS publication_types_exist,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='protected_publication_complete' AND tgdeferrable AND tginitdeferred) AS atomic_original_guard,
 EXISTS(SELECT 1 FROM pg_policies WHERE tablename='thesis_updates' AND policyname='protected_updates_read' AND permissive='RESTRICTIVE') AS updates_protected,
 EXISTS(SELECT 1 FROM pg_policies WHERE tablename='thesis_comments' AND policyname='protected_comments_read' AND permissive='RESTRICTIVE') AS comments_protected,
 NOT has_function_privilege('anon','public.read_protected_thesis(uuid)','EXECUTE') AS anonymous_body_denied,
 has_function_privilege('authenticated','public.publish_protected_thesis(uuid,jsonb,jsonb)','EXECUTE') AS authenticated_publishing,
 NOT has_function_privilege('authenticated','thesis_commerce.protected_publication_complete()','EXECUTE') AS internal_guard_private,
 EXISTS(SELECT 1 FROM storage.buckets WHERE id='thesis-images' AND NOT public) AS images_bucket_private;
