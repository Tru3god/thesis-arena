-- Read-only safety checks after the migration, before enabling devnet submissions.
-- Every result should be true. These do not enable submissions or real-money funding.
SELECT
 to_regclass('public.research_bounty_submissions') IS NOT NULL AS submissions_present,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.research_bounty_submissions'::regclass) AS submissions_rls,
 (SELECT relrowsecurity FROM pg_class WHERE oid='thesis_bounties.reviewers'::regclass) AS reviewers_rls,
 (SELECT count(*)=1 AND bool_and(NOT enabled AND NOT submissions_enabled AND network='solana-devnet') FROM thesis_bounties.deployment) AS funding_and_submissions_disabled,
 NOT has_table_privilege('authenticated','public.research_bounty_submissions','INSERT,UPDATE,DELETE,TRUNCATE') AS client_cannot_forge_submissions,
 NOT has_table_privilege('anon','public.research_bounty_submissions','INSERT,UPDATE,DELETE,TRUNCATE') AS anonymous_cannot_forge_submissions,
 NOT has_table_privilege('service_role','public.research_bounty_submissions','INSERT,UPDATE,DELETE,TRUNCATE') AS backend_uses_controlled_functions,
 NOT has_function_privilege('authenticated','public.research_bounty_submission_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS submission_commands_backend_only,
 NOT has_function_privilege('anon','public.research_bounty_submission_command(text,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') AS submission_commands_not_public;
