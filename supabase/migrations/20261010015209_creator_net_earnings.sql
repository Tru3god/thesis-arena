-- Read-only creator analytics over existing finalized receipts; no financial writes.
BEGIN;
SET LOCAL lock_timeout='5s';
-- Include cancelled memberships in historical earnings; the existing current-membership index is partial.
CREATE INDEX subscriptions_creator_history ON thesis_commerce.creator_subscriptions(creator_id,id);
CREATE FUNCTION thesis_commerce.creator_net_earnings(_source text DEFAULT 'all', _page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE viewer uuid:=auth.uid(); result jsonb;
BEGIN
 IF viewer IS NULL THEN RAISE EXCEPTION 'Sign in to view earnings'; END IF;
 IF _source IS NULL OR _source NOT IN ('all','tips','premium','subscriptions') OR _page IS NULL OR _page<0 OR _page>100000 THEN RAISE EXCEPTION 'Invalid earnings page'; END IF;
 WITH receipts AS (
  SELECT 'tip:'||t.id::text id,'tips'::text source,t.creator_atomic::numeric net_atomic,t.signature,t.verified_at received_at,t.thesis_id
  FROM public.thesis_tips t WHERE t.creator_id=viewer AND t.status='confirmed'
  UNION ALL
  SELECT 'payment:'||p.id::text,CASE WHEN p.kind='premium' THEN 'premium' ELSE 'subscriptions' END,p.creator_atomic::numeric,p.signature,p.verified_at,v.thesis_id
  FROM public.research_payments p LEFT JOIN public.research_versions v ON v.id=p.version_id
  WHERE p.creator_id=viewer AND p.status='confirmed'
  UNION ALL
  SELECT 'renewal:'||r.id::text,'subscriptions',(a.amount_atomic*9/10)::numeric,r.signature,r.updated_at,NULL::uuid
  FROM thesis_commerce.subscription_renewal_attempts r
  JOIN thesis_commerce.subscription_renewal_agreements a ON a.id=r.agreement_id
  JOIN thesis_commerce.creator_subscriptions s ON s.id=a.subscription_id
  WHERE s.creator_id=viewer AND r.status='confirmed'
 ), totals AS (
  SELECT jsonb_build_object('total_atomic',coalesce(sum(net_atomic),0)::text,
   'tips_atomic',coalesce(sum(net_atomic) FILTER(WHERE source='tips'),0)::text,
   'premium_atomic',coalesce(sum(net_atomic) FILTER(WHERE source='premium'),0)::text,
   'subscriptions_atomic',coalesce(sum(net_atomic) FILTER(WHERE source='subscriptions'),0)::text,
   'count',count(*)) value FROM receipts
 ), history AS (
  SELECT id,source,net_atomic::text,signature,received_at,thesis_id FROM receipts
  WHERE _source='all' OR source=_source ORDER BY received_at DESC,id DESC LIMIT 21 OFFSET _page*20
 )
 SELECT value||jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.received_at DESC,h.id DESC) FROM history h),'[]'::jsonb)) INTO result FROM totals;
 RETURN result;
END $$;
-- The definer is private and owns the lookup; neither callers nor the server choose a creator ID.
CREATE FUNCTION public.my_creator_earnings(_source text DEFAULT 'all',_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT thesis_commerce.creator_net_earnings(_source,_page)
$$;
REVOKE ALL ON FUNCTION thesis_commerce.creator_net_earnings(text,integer),public.my_creator_earnings(text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION thesis_commerce.creator_net_earnings(text,integer),public.my_creator_earnings(text,integer) TO authenticated;
COMMIT;
