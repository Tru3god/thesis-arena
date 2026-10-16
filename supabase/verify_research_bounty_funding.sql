-- Read-only post-migration check. Run in the app's Lovable Cloud database.
-- Every result should be true; devnet and real-money funding stay DISABLED.
SELECT
 to_regclass('public.research_request_drafts') IS NOT NULL AS existing_drafts_preserved,
 to_regclass('public.research_bounty_funding') IS NOT NULL AS escrow_links_present,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.research_bounty_funding'::regclass) AS escrow_links_rls,
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_bounties.deployment'::regclass) AS deployment_rls,
 (SELECT count(*)=1 AND bool_and(NOT enabled AND network='solana-devnet') FROM thesis_bounties.deployment) AS funding_disabled,
 NOT has_table_privilege('authenticated','public.research_bounty_funding','INSERT,UPDATE,DELETE,TRUNCATE') AS client_cannot_write_receipts,
 NOT has_table_privilege('anon','public.research_bounty_funding','INSERT,UPDATE,DELETE,TRUNCATE') AS anonymous_cannot_write_receipts,
 NOT has_table_privilege('service_role','public.research_bounty_funding','INSERT,UPDATE,DELETE,TRUNCATE') AS backend_uses_controlled_functions,
 NOT has_function_privilege('authenticated','public.prepare_research_bounty_funding(uuid,uuid,uuid,integer,text,text,text)','EXECUTE') AS preparation_backend_only,
 NOT has_function_privilege('authenticated','public.record_research_bounty_funding(uuid,uuid,uuid,text,bigint,timestamptz,jsonb)','EXECUTE') AS verification_backend_only;
