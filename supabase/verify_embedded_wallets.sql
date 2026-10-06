SELECT
 to_regclass('public.user_embedded_wallets') IS NOT NULL AS wallet_metadata_exists,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_embedded_wallets'::regclass) AS rls_enabled,
 has_table_privilege('authenticated','public.user_embedded_wallets','SELECT') AS owner_reads_granted,
 NOT has_table_privilege('anon','public.user_embedded_wallets','SELECT') AS anonymous_reads_denied,
 NOT has_table_privilege('authenticated','public.user_embedded_wallets','INSERT') AS client_insert_denied,
 NOT has_table_privilege('authenticated','public.user_embedded_wallets','UPDATE') AS client_update_denied,
 NOT has_table_privilege('authenticated','public.user_embedded_wallets','DELETE') AS client_delete_denied,
 NOT has_table_privilege('authenticated','public.user_embedded_wallets','TRUNCATE') AS client_truncate_denied,
 NOT has_function_privilege('authenticated','public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text)','EXECUTE') AS client_sync_denied,
 has_function_privilege('service_role','public.record_embedded_wallet_metadata(uuid,uuid,text,text,text,text)','EXECUTE') AS backend_sync_granted,
 has_function_privilege('authenticated','public.read_embedded_wallet_metadata()','EXECUTE') AS session_read_granted,
 NOT has_function_privilege('anon','public.read_embedded_wallet_metadata()','EXECUTE') AS anonymous_session_read_denied,
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_embedded_wallets' AND column_name NOT IN ('id','user_id','privy_user_id','wallet_id','chain_type','address','supported_networks','status','created_at','updated_at')) AS only_metadata_columns;
