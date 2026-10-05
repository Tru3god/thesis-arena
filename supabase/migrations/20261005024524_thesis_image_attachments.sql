-- Optional attachments. Preserve all existing originals and storage buckets.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass) THEN RAISE EXCEPTION 'Storage RLS must be enabled'; END IF;
 IF EXISTS (SELECT 1 FROM storage.buckets WHERE id='thesis-images' AND
 (name<>'thesis-images' OR public IS DISTINCT FROM false OR file_size_limit IS DISTINCT FROM 5242880 OR allowed_mime_types IS DISTINCT FROM ARRAY['image/png']::text[]))
 THEN RAISE EXCEPTION 'Existing thesis-images settings differ; inspect without overwriting'; END IF;
END $$;
ALTER TABLE public.theses ADD COLUMN image_paths text[] NOT NULL DEFAULT '{}'::text[]
 CHECK (cardinality(image_paths)<=10 AND array_position(image_paths,NULL) IS NULL AND (cardinality(image_paths)=0 OR array_ndims(image_paths)=1));
CREATE INDEX theses_image_paths ON public.theses USING gin(image_paths) WHERE cardinality(image_paths)>0;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('thesis-images','thesis-images',false,5242880,ARRAY['image/png']) ON CONFLICT(id) DO NOTHING;
CREATE FUNCTION thesis_private.validate_thesis_images() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE path text; metadata jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.image_paths IS DISTINCT FROM OLD.image_paths THEN RAISE EXCEPTION 'Published analysis images are immutable'; END IF;
  RETURN NEW;
 END IF;
 IF cardinality(NEW.image_paths)<>(SELECT count(DISTINCT p) FROM unnest(NEW.image_paths) p) THEN RAISE EXCEPTION 'Duplicate image attachments'; END IF;
 FOREACH path IN ARRAY NEW.image_paths LOOP
  IF NEW.is_demo OR NEW.author_id IS NULL OR path !~ ('^'||NEW.author_id::text||'/'||NEW.id::text||'/[a-f0-9-]{36}\.png$') THEN RAISE EXCEPTION 'Attach images uploaded for your own thesis'; END IF;
  SELECT o.metadata INTO metadata FROM storage.objects o WHERE o.bucket_id='thesis-images' AND o.name=path AND o.owner_id=NEW.author_id::text FOR SHARE;
  IF NOT FOUND OR metadata->>'mimetype' IS DISTINCT FROM 'image/png' OR coalesce((metadata->>'size')::bigint,0) NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Image attachment is missing or invalid'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION thesis_private.validate_thesis_images() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_thesis_images_validate BEFORE INSERT OR UPDATE ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_private.validate_thesis_images();
-- Restrictive guards also constrain unrelated permissive policies on this shared table.
CREATE POLICY thesis_images_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING (
 bucket_id<>'thesis-images' OR (owner_id=(SELECT auth.uid()::text) AND (storage.foldername(name))[1]=(SELECT auth.uid()::text))
 OR EXISTS(SELECT 1 FROM public.theses t WHERE NOT t.is_demo AND t.status IN ('published','resolved') AND t.image_paths @> ARRAY[name]));
CREATE POLICY thesis_images_read ON storage.objects FOR SELECT TO anon,authenticated USING (
 bucket_id='thesis-images' AND ((owner_id=(SELECT auth.uid()::text) AND (storage.foldername(name))[1]=(SELECT auth.uid()::text))
 OR EXISTS(SELECT 1 FROM public.theses t WHERE NOT t.is_demo AND t.status IN ('published','resolved') AND t.image_paths @> ARRAY[name])));
CREATE POLICY thesis_images_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated WITH CHECK (
 bucket_id<>'thesis-images' OR (owner_id=(SELECT auth.uid()::text) AND name ~ ('^'||(SELECT auth.uid()::text)||'/[a-f0-9-]{36}/[a-f0-9-]{36}\.png$')));
CREATE POLICY thesis_images_owner_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK (
 bucket_id='thesis-images' AND owner_id=(SELECT auth.uid()::text) AND name ~ ('^'||(SELECT auth.uid()::text)||'/[a-f0-9-]{36}/[a-f0-9-]{36}\.png$'));
-- New object names only: uploads cannot overwrite or remove an immutable attachment,
-- even when a publication and another storage request race. Other buckets are unaffected.
CREATE POLICY thesis_images_no_replace ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated USING(bucket_id<>'thesis-images') WITH CHECK(bucket_id<>'thesis-images');
CREATE POLICY thesis_images_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated USING(bucket_id<>'thesis-images');
NOTIFY pgrst,'reload schema';
COMMIT;
