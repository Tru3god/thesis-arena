-- Future events only. Existing receipts, thesis content and membership rules remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.user_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 event_key text NOT NULL CHECK(length(event_key) BETWEEN 1 AND 150),
 kind text NOT NULL CHECK(kind IN ('tip_received','tip_sent','premium_earned','purchase_confirmed','new_inner_thesian','subscription_earned','subscription_confirmed','renewal_earned','renewal_confirmed','renewal_attention','new_thesis')),
 actor_username text,
 actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
 thesis_id uuid REFERENCES public.theses(id) ON DELETE RESTRICT,
 headline text,
 net_atomic bigint CHECK(net_atomic>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 UNIQUE(recipient_id,event_key)
);
CREATE INDEX notifications_recipient_history ON public.user_notifications(recipient_id,created_at DESC,id DESC);
CREATE INDEX notifications_recipient_unread ON public.user_notifications(recipient_id) WHERE read_at IS NULL;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notifications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(id,recipient_id,kind,actor_username,actor_id,thesis_id,headline,net_atomic,created_at,read_at),UPDATE(read_at) ON public.user_notifications TO authenticated;
CREATE POLICY notifications_owner_read ON public.user_notifications FOR SELECT TO authenticated USING(recipient_id=(SELECT auth.uid()));
CREATE POLICY notifications_owner_read_state ON public.user_notifications FOR UPDATE TO authenticated USING(recipient_id=(SELECT auth.uid())) WITH CHECK(recipient_id=(SELECT auth.uid()));
CREATE FUNCTION thesis_commerce.notification_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Notifications are retained'; END IF;
 IF (to_jsonb(NEW)-'read_at') IS DISTINCT FROM (to_jsonb(OLD)-'read_at') THEN RAISE EXCEPTION 'Notification content is immutable'; END IF;
 IF NEW.read_at IS DISTINCT FROM OLD.read_at THEN
  IF OLD.read_at IS NOT NULL OR NEW.read_at IS NULL THEN RAISE EXCEPTION 'Read state cannot be reset'; END IF;
  NEW.read_at:=now();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_guard BEFORE UPDATE OR DELETE ON public.user_notifications FOR EACH ROW EXECUTE FUNCTION thesis_commerce.notification_guard();
CREATE FUNCTION thesis_commerce.notify_tip() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handle text;
BEGIN
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM 'confirmed' THEN
  SELECT username INTO handle FROM public.profiles WHERE id=NEW.payer_id;
  INSERT INTO public.user_notifications(recipient_id,event_key,kind,actor_username,actor_id,thesis_id,net_atomic)
  VALUES(NEW.creator_id,'tip:'||NEW.id,'tip_received',handle,NEW.payer_id,NEW.thesis_id,NEW.creator_atomic),
        (NEW.payer_id,'tip:'||NEW.id,'tip_sent',NEW.creator_handle,NEW.creator_id,NEW.thesis_id,NULL)
  ON CONFLICT(recipient_id,event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_tip AFTER UPDATE OF status ON public.thesis_tips FOR EACH ROW EXECUTE FUNCTION thesis_commerce.notify_tip();
CREATE FUNCTION thesis_commerce.notify_research_payment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handle text; creator_handle text; thesis uuid; title text; subscription_status text;
BEGIN
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM 'confirmed' THEN
  SELECT username INTO handle FROM public.profiles WHERE id=NEW.payer_id;
  SELECT username INTO creator_handle FROM public.profiles WHERE id=NEW.creator_id;
  SELECT status INTO subscription_status FROM thesis_commerce.creator_subscriptions WHERE id=NEW.subscription_id;
  SELECT v.thesis_id,left(t.headline,180) INTO thesis,title FROM public.research_versions v JOIN public.theses t ON t.id=v.thesis_id WHERE v.id=NEW.version_id;
  INSERT INTO public.user_notifications(recipient_id,event_key,kind,actor_username,actor_id,thesis_id,headline,net_atomic)
  VALUES(NEW.creator_id,'payment:'||NEW.id,CASE WHEN NEW.kind='premium' THEN 'premium_earned' WHEN subscription_status='cancelled' THEN 'subscription_earned' ELSE 'new_inner_thesian' END,handle,NEW.payer_id,thesis,title,NEW.creator_atomic),
        (NEW.payer_id,'payment:'||NEW.id,CASE WHEN NEW.kind='premium' THEN 'purchase_confirmed' ELSE 'subscription_confirmed' END,creator_handle,NEW.creator_id,thesis,title,NULL)
  ON CONFLICT(recipient_id,event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_research_payment AFTER UPDATE OF status ON public.research_payments FOR EACH ROW EXECUTE FUNCTION thesis_commerce.notify_research_payment();
CREATE FUNCTION thesis_commerce.notify_renewal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE agreement thesis_commerce.subscription_renewal_agreements; membership thesis_commerce.creator_subscriptions; creator_handle text;
BEGIN
 SELECT * INTO agreement FROM thesis_commerce.subscription_renewal_agreements WHERE id=NEW.agreement_id;
 SELECT * INTO membership FROM thesis_commerce.creator_subscriptions WHERE id=agreement.subscription_id;
 SELECT username INTO creator_handle FROM public.profiles WHERE id=membership.creator_id;
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM 'confirmed' THEN
  -- Resolve the earlier attention badge after exact confirmed settlement. Keep its history.
  UPDATE public.user_notifications SET read_at=now() WHERE recipient_id=membership.subscriber_id AND event_key='attention:'||NEW.id AND read_at IS NULL;
  INSERT INTO public.user_notifications(recipient_id,event_key,kind,actor_username,actor_id,net_atomic)
  VALUES(membership.creator_id,'renewal:'||NEW.id,'renewal_earned',NULL,NULL,agreement.amount_atomic*9/10),
        (membership.subscriber_id,'renewal:'||NEW.id,'renewal_confirmed',creator_handle,membership.creator_id,NULL)
  ON CONFLICT(recipient_id,event_key) DO NOTHING;
 ELSIF membership.status='active' AND ((NEW.status='failed' AND OLD.status IS DISTINCT FROM 'failed') OR (NEW.last_error IS NOT NULL AND NEW.last_error IS DISTINCT FROM OLD.last_error)) THEN
  INSERT INTO public.user_notifications(recipient_id,event_key,kind,actor_username,actor_id)
  VALUES(membership.subscriber_id,'attention:'||NEW.id,'renewal_attention',creator_handle,membership.creator_id)
  ON CONFLICT(recipient_id,event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_renewal AFTER UPDATE OF status,last_error ON thesis_commerce.subscription_renewal_attempts FOR EACH ROW EXECUTE FUNCTION thesis_commerce.notify_renewal();
CREATE FUNCTION thesis_commerce.notify_publication() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='published' AND NOT NEW.is_demo AND NEW.author_id IS NOT NULL AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
  INSERT INTO public.user_notifications(recipient_id,event_key,kind,actor_username,actor_id,thesis_id,headline)
  SELECT s.subscriber_id,'thesis:'||NEW.id,'new_thesis',p.username,s.creator_id,NEW.id,left(NEW.headline,180)
  FROM thesis_commerce.creator_subscriptions s JOIN public.profiles p ON p.id=s.creator_id
  WHERE s.creator_id=NEW.author_id AND s.status='active'
   AND EXISTS(SELECT 1 FROM thesis_commerce.subscription_periods period WHERE period.subscription_id=s.id AND period.period_start<=now() AND period.period_end>now())
  ON CONFLICT(recipient_id,event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notify_publication AFTER INSERT OR UPDATE OF status ON public.theses FOR EACH ROW EXECUTE FUNCTION thesis_commerce.notify_publication();
CREATE FUNCTION public.my_notifications(_unread boolean DEFAULT false,_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to view notifications'; END IF;
 IF _page IS NULL OR _page<0 OR _page>100000 OR _unread IS NULL THEN RAISE EXCEPTION 'Invalid notifications page'; END IF;
 RETURN jsonb_build_object('unread_count',(SELECT count(*) FROM public.user_notifications WHERE recipient_id=auth.uid() AND read_at IS NULL),
 'rows',coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC,n.id DESC) FROM (
 SELECT n.id,n.kind,coalesce(p.username,n.actor_username) actor_username,n.thesis_id,n.headline,n.net_atomic::text,n.created_at,n.read_at FROM public.user_notifications n LEFT JOIN public.profiles p ON p.id=n.actor_id
 WHERE n.recipient_id=auth.uid() AND (NOT _unread OR n.read_at IS NULL) ORDER BY n.created_at DESC,n.id DESC LIMIT 21 OFFSET _page*20
 ) n),'[]'::jsonb));
END $$;
CREATE FUNCTION public.mark_notifications_read(_ids uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE changed integer;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in'; END IF;
 IF _ids IS NULL OR cardinality(_ids)>100 THEN RAISE EXCEPTION 'Select up to 100 notifications'; END IF;
 UPDATE public.user_notifications SET read_at=now() WHERE recipient_id=auth.uid() AND read_at IS NULL AND id=ANY(_ids);
 GET DIAGNOSTICS changed=ROW_COUNT; RETURN changed;
END $$;
REVOKE ALL ON FUNCTION thesis_commerce.notification_guard(),thesis_commerce.notify_tip(),thesis_commerce.notify_research_payment(),thesis_commerce.notify_renewal(),thesis_commerce.notify_publication(),public.my_notifications(boolean,integer),public.mark_notifications_read(uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_notifications(boolean,integer),public.mark_notifications_read(uuid[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
