import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export type NotificationKind =
  | "tip_received"
  | "tip_sent"
  | "premium_earned"
  | "purchase_confirmed"
  | "subscription_earned"
  | "new_inner_thesian"
  | "subscription_confirmed"
  | "renewal_earned"
  | "renewal_confirmed"
  | "renewal_attention"
  | "new_thesis";
export type ThesisNotification = {
  id: string;
  kind: NotificationKind;
  actor_username: string | null;
  thesis_id: string | null;
  headline: string | null;
  net_atomic: string | null;
  created_at: string;
  read_at: string | null;
};
export type NotificationsResult = { unread_count: number; rows: ThesisNotification[] };
export const readNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ unread: z.boolean(), page: z.number().int().min(0).max(100000) })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await (context.supabase as unknown as SupabaseClient).rpc("my_notifications", {
      _unread: data.unread,
      _page: data.page,
    });
    if (result.error || !result.data)
      throw new Error("Could not load notifications. Please try again.");
    return result.data as unknown as NotificationsResult;
  });
export const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ ids: z.array(z.string().uuid()).max(100) })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await (context.supabase as unknown as SupabaseClient).rpc(
      "mark_notifications_read",
      { _ids: data.ids },
    );
    if (result.error) throw new Error("Could not mark notifications as read. Please try again.");
    return result.data as number;
  });
