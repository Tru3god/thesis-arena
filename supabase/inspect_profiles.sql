-- Read-only inspection before the public-profile rollout. No account details.
SELECT id,name,public,file_size_limit,allowed_mime_types FROM storage.buckets ORDER BY id;
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname='storage' AND tablename='objects' ORDER BY policyname;
SELECT column_name,data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='theses'
AND column_name IN ('prediction_outcome','resolution_verified_at','resolution_source');
