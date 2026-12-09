-- Restore the intended checkout grants after a broad public-schema restore.
-- No records, policies, function bodies, prices or financial flags are changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

REVOKE ALL ON public.research_payments FROM PUBLIC,anon,authenticated,service_role;
-- Clear column-level grants too, so private quote/session data cannot survive a restore.
DO $$ DECLARE cols text; BEGIN
 SELECT string_agg(quote_ident(attname),',' ORDER BY attnum) INTO cols
 FROM pg_attribute WHERE attrelid='public.research_payments'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE 'REVOKE ALL ('||cols||') ON public.research_payments FROM PUBLIC,anon,authenticated,service_role';
END $$;
GRANT SELECT(id,payer_id,creator_id,kind,version_id,plan_id,subscription_id,network,mint,
 gross_atomic,creator_atomic,platform_atomic,signature,status,created_at,verified_at)
 ON public.research_payments TO authenticated;
GRANT SELECT ON public.research_payments TO service_role;

REVOKE ALL ON FUNCTION public.prepare_direct_research_payment(uuid,uuid,uuid,text,uuid,jsonb,text),
 public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint),
 public.my_creator_membership(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_direct_research_payment(uuid,uuid,uuid,text,uuid,jsonb,text),
 public.settle_direct_research_payment(uuid,uuid,uuid,text,text,text,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.my_creator_membership(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
