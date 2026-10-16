-- Read-only safety verification. All booleans should be true before enabling devnet trials.
SELECT
 to_regclass('public.research_bounty_award_proposals') IS NOT NULL AS award_proposals_present,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.research_bounty_award_proposals'::regclass) AS award_proposals_rls,
 (SELECT count(*)=1 AND bool_and(NOT enabled AND NOT submissions_enabled AND NOT awards_enabled AND network='solana-devnet') FROM thesis_bounties.deployment) AS all_transaction_gates_disabled,
 NOT has_table_privilege('anon','public.research_bounty_award_proposals','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS anonymous_has_no_proposal_access,
 NOT has_table_privilege('authenticated','public.research_bounty_award_proposals','INSERT,UPDATE,DELETE,TRUNCATE') AS clients_cannot_forge_proposals,
 NOT has_table_privilege('service_role','public.research_bounty_award_proposals','INSERT,UPDATE,DELETE,TRUNCATE') AS backend_uses_controlled_commands,
 NOT has_function_privilege('authenticated','public.research_bounty_award_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS award_commands_backend_only,
 NOT has_function_privilege('anon','public.research_bounty_award_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS award_commands_not_public;
