-- Read-only. All booleans must be true before enabling any test transactions.
SELECT
 to_regclass('public.research_bounty_funding_transactions') IS NOT NULL AS funding_outbox_exists,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.research_bounty_funding_transactions'::regclass) AS rls_enabled,
 EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='research_bounty_funding_transactions' AND policyname='research_funding_transaction_owner' AND cmd='SELECT') AS owner_read_policy,
 has_table_privilege('authenticated','public.research_bounty_funding_transactions','SELECT') AS owner_can_read,
 NOT has_table_privilege('anon','public.research_bounty_funding_transactions','SELECT') AS anonymous_cannot_read,
 NOT has_table_privilege('authenticated','public.research_bounty_funding_transactions','INSERT,UPDATE,DELETE,TRUNCATE') AS client_writes_blocked,
 NOT has_table_privilege('service_role','public.research_bounty_funding_transactions','INSERT,UPDATE,DELETE,TRUNCATE') AS direct_backend_writes_blocked,
 EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='research_funding_one_pending' AND indexdef LIKE 'CREATE UNIQUE INDEX%') AS one_pending_attempt,
 NOT has_function_privilege('anon','public.research_bounty_funding_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AND NOT has_function_privilege('authenticated','public.research_bounty_funding_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS commands_backend_only,
 has_function_privilege('service_role','public.research_bounty_funding_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS backend_command_available,
 (SELECT NOT enabled AND NOT submissions_enabled AND NOT awards_enabled FROM thesis_bounties.deployment WHERE singleton) AS all_transaction_gates_disabled;
