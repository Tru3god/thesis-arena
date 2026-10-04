-- Follow-up for installations with explicit anon function default grants.
-- Changes only these two RPC grants; preserves all records and other APIs.
BEGIN;
REVOKE ALL ON FUNCTION public.thesis_can_review() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thesis_can_review() TO authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
