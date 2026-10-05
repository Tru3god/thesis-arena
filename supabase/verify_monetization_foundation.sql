-- Read only. Verifies configuration; behavioral checks run in the isolated test suite.
SELECT
 (SELECT count(*)=5 AND bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE (n.nspname='public' AND c.relname IN ('research_versions','research_offers','research_entitlements'))
 OR (n.nspname='thesis_commerce' AND c.relname IN ('version_content','approved_assets'))) AS all_tables_have_rls,
 NOT has_table_privilege('anon','public.research_entitlements','SELECT') AND
 NOT has_table_privilege('authenticated','public.research_entitlements','INSERT') AND
 NOT has_table_privilege('authenticated','public.research_versions','INSERT') AND
 NOT has_table_privilege('authenticated','public.research_offers','INSERT') AS client_writes_restricted,
 NOT has_table_privilege('anon','thesis_commerce.version_content','SELECT') AND
 NOT has_table_privilege('authenticated','thesis_commerce.version_content','SELECT') AS bodies_private,
 NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='thesis_commerce'
 AND p.prosecdef AND (NOT ('search_path=""'=ANY(p.proconfig)) OR EXISTS(SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))) AS definer_functions_hardened,
 (SELECT count(*)=5 FROM pg_proc p WHERE p.oid IN (
 to_regprocedure('public.create_research_version(uuid,uuid,text,text,text[])'),to_regprocedure('public.read_research_version(uuid)'),
 to_regprocedure('public.create_research_offer(uuid,uuid,text,text,text)'),to_regprocedure('public.grant_research_update(uuid,uuid)'),
 to_regprocedure('public.research_payment_assets()')) AND NOT p.prosecdef) AS api_wrappers_are_invokers,
 EXISTS(SELECT 1 FROM storage.buckets WHERE id='research-premium-images' AND public=false AND file_size_limit=5242880 AND allowed_mime_types=ARRAY['image/png']) AS premium_bucket_private,
 (SELECT count(*)=4 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND permissive='RESTRICTIVE'
 AND policyname IN ('premium_images_read_guard','premium_images_insert_guard','premium_images_no_replace','premium_images_no_delete')) AS restrictive_storage_guards_present,
 (SELECT count(*)=4 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('research_versions_immutable','research_content_immutable','research_offers_immutable','research_access_immutable')) AS immutable_records_protected,
 NOT has_function_privilege('anon','public.create_research_version(uuid,uuid,text,text,text[])','EXECUTE') AND
 NOT has_function_privilege('anon','public.read_research_version(uuid)','EXECUTE') AS anonymous_mutations_and_body_reads_denied,
 (SELECT count(*)=2 FROM thesis_commerce.approved_assets WHERE symbol='USDC' AND decimals=6 AND enabled) AS mainnet_usdc_configured;
