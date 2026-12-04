-- Restore the application's original access boundaries after a backup restore.
-- Permissions only: no function bodies, policies, predictions or receipts change.
BEGIN;
SET LOCAL lock_timeout = '5s';

REVOKE ALL ON FUNCTION public.thesis_claim_settlements(),
 public.thesis_record_settlement(uuid,uuid,jsonb),
 public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thesis_claim_settlements(),
 public.thesis_record_settlement(uuid,uuid,jsonb),
 public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text) TO service_role;

REVOKE ALL ON FUNCTION public.read_embedded_wallet_metadata(),
 public.thesis_can_review(),
 public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_embedded_wallet_metadata(),
 public.thesis_can_review(),
 public.thesis_review_resolution(uuid,text,text,text,text,boolean,jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.guard_thesis_tip(),public.set_thesis_author(),
 public.set_comment_author() FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON public.user_embedded_wallets FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.user_embedded_wallets TO authenticated;
GRANT SELECT,INSERT ON public.user_embedded_wallets TO service_role;
REVOKE ALL ON public.thesis_settlement_evidence,public.thesis_resolution_requests
 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.thesis_settlement_evidence,public.thesis_resolution_requests
 TO anon,authenticated;
GRANT INSERT ON public.thesis_resolution_requests TO authenticated;

REVOKE ALL ON public.thesis_tips FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(id,thesis_id,payer_id,creator_id,network,mint,gross_atomic,
 creator_atomic,platform_atomic,signature,status,created_at,verified_at)
 ON public.thesis_tips TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.thesis_tips TO service_role;

-- TRUNCATE bypasses RLS; application users never need schema administration.
REVOKE TRUNCATE,REFERENCES,TRIGGER ON ALL TABLES IN SCHEMA public
 FROM PUBLIC,anon,authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
