SELECT
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_notifications'::regclass) AS notifications_rls,
 NOT has_table_privilege('anon','public.user_notifications','SELECT') AS anonymous_denied,
 NOT has_table_privilege('authenticated','public.user_notifications','INSERT') AS client_insert_denied,
 NOT has_table_privilege('service_role','public.user_notifications','INSERT') AS backend_direct_insert_denied,
 NOT has_column_privilege('authenticated','public.user_notifications','recipient_id','UPDATE') AS recipient_immutable,
 has_function_privilege('authenticated','public.my_notifications(boolean,integer)','EXECUTE') AS owner_read_available,
 has_function_privilege('authenticated','public.mark_notifications_read(uuid[])','EXECUTE') AS owner_mark_read_available,
 (SELECT count(*)=4 FROM pg_trigger WHERE tgname IN ('notify_tip','notify_research_payment','notify_renewal','notify_publication') AND tgenabled='O') AS event_triggers_enabled;
