SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.thesis_tips'::regclass) AS tips_rls,
 NOT has_table_privilege('anon','public.thesis_tips','SELECT') AS anonymous_reads_denied,
 NOT has_table_privilege('authenticated','public.thesis_tips','INSERT,UPDATE,DELETE') AS client_writes_denied,
 has_column_privilege('authenticated','public.thesis_tips','gross_atomic','SELECT') AS participant_receipts_readable,
 NOT has_column_privilege('authenticated','public.thesis_tips','message_digest','SELECT') AS verification_data_private,
 NOT has_function_privilege('authenticated','public.guard_thesis_tip()','EXECUTE') AS trigger_not_callable,
 EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.thesis_tips'::regclass AND polname='tip_participants_read') AS participant_policy,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.thesis_tips'::regclass AND tgname='thesis_tips_guard' AND NOT tgisinternal) AS receipts_guarded,
 EXISTS(SELECT 1 FROM pg_index WHERE indrelid='public.thesis_tips'::regclass AND indisunique AND pg_get_indexdef(indexrelid) LIKE '%(signature)%') AS signature_replay_protection;
