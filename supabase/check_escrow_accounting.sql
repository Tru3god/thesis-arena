SELECT
 to_regclass('public.research_versions') IS NOT NULL AND to_regclass('public.research_offers') IS NOT NULL AND to_regclass('public.research_entitlements') IS NOT NULL AS edition_foundation_present,
 to_regclass('thesis_commerce.escrow_deployments') IS NULL AND to_regclass('thesis_commerce.escrow_receipts') IS NULL AND to_regclass('thesis_commerce.escrow_journal') IS NULL AS no_object_conflicts,
 EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls) AS backend_role_present,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='research_access_immutable' AND NOT tgisinternal) AS lifetime_grants_protected;
