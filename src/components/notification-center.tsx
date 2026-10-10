import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import {
  readNotifications,
  markNotificationsRead,
  type ThesisNotification,
} from "@/lib/notifications";
import { notificationText } from "@/lib/notification-text";
import { Button } from "./ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";

function target(note: ThesisNotification) {
  if (
    [
      "tip_received",
      "premium_earned",
      "new_inner_thesian",
      "subscription_earned",
      "renewal_earned",
    ].includes(note.kind)
  )
    return "earnings";
  if (note.thesis_id) return "thesis";
  return note.kind === "tip_sent" ? "wallet" : "profile";
}
export function NotificationCenter() {
  const { user, ready } = useSession();
  const [open, setOpen] = useState(false),
    [unread, setUnread] = useState(false),
    [page, setPage] = useState(0);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["notifications", user?.id, unread, page],
    enabled: ready && !!user,
    queryFn: () => readNotifications({ data: { unread, page } }),
    refetchInterval: 30000,
  });
  const mutation = useMutation({
    mutationFn: (ids: string[]) => markNotificationsRead({ data: { ids } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
  });
  if (!ready || !user) return null;
  const count = query.data?.unread_count ?? 0;
  const rows = query.data?.rows.slice(0, 20) ?? [];
  const unreadIds = rows.filter((n) => !n.read_at).map((n) => n.id);
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) void query.refetch();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative shrink-0"
          aria-label={
            query.isError
              ? "Notifications unavailable"
              : `Notifications${count ? `, ${count} unread` : ""}`
          }
        >
          <Bell size={20} />
          {count > 0 && (
            <span
              className="absolute -right-1 -top-1 rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground"
              aria-hidden="true"
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(420px,calc(100vw-24px))] max-h-[min(650px,80dvh)] overflow-y-auto p-4"
        aria-label="Notifications"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold">Notifications</h2>
          <Button
            size="sm"
            variant="ghost"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Refresh
          </Button>
        </div>
        <div className="my-3 flex flex-wrap gap-2">
          {[false, true].map((value) => (
            <Button
              key={String(value)}
              size="sm"
              variant={unread === value ? "default" : "outline"}
              aria-pressed={unread === value}
              onClick={() => {
                setUnread(value);
                setPage(0);
              }}
            >
              {value ? "Unread" : "All"}
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            disabled={!unreadIds.length || mutation.isPending}
            onClick={() => mutation.mutate(unreadIds)}
          >
            Mark page read
          </Button>
        </div>
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        {query.isPending ? (
          <p role="status">Loading notifications…</p>
        ) : query.isError ? (
          <div role="alert">
            <p>{query.error.message}</p>
            <Button size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : !rows.length ? (
          <p className="quiet-copy">
            {unread ? "No unread notifications." : "No notifications yet."}
          </p>
        ) : (
          <ul className="space-y-3">
            {rows.map((note) => (
              <li key={note.id} className={`border p-3 ${note.read_at ? "" : "border-primary"}`}>
                <p>
                  {!note.read_at && <span className="text-xs font-bold">NEW · </span>}
                  {notificationText(note)}
                </p>
                {note.headline && <p className="mt-1 text-sm break-words">{note.headline}</p>}
                <time
                  className="my-2 block text-xs text-muted-foreground"
                  dateTime={note.created_at}
                >
                  {new Date(note.created_at).toLocaleString()}
                </time>
                <div className="flex flex-wrap items-center gap-3">
                  {target(note) === "earnings" ? (
                    <Link
                      to="/earnings"
                      className="inline-link"
                      onClick={() => {
                        if (!note.read_at) mutation.mutate([note.id]);
                        setOpen(false);
                      }}
                    >
                      View earnings
                    </Link>
                  ) : target(note) === "thesis" ? (
                    <Link
                      to="/thesis/$id"
                      params={{ id: note.thesis_id! }}
                      className="inline-link"
                      onClick={() => {
                        if (!note.read_at) mutation.mutate([note.id]);
                        setOpen(false);
                      }}
                    >
                      View thesis
                    </Link>
                  ) : target(note) === "profile" && note.actor_username ? (
                    <Link
                      to="/profile/$username"
                      params={{ username: note.actor_username }}
                      className="inline-link"
                      onClick={() => {
                        if (!note.read_at) mutation.mutate([note.id]);
                        setOpen(false);
                      }}
                    >
                      Manage subscription
                    </Link>
                  ) : (
                    <Link
                      to={target(note) === "wallet" ? "/wallet" : "/profile"}
                      className="inline-link"
                      onClick={() => {
                        if (!note.read_at) mutation.mutate([note.id]);
                        setOpen(false);
                      }}
                    >
                      {target(note) === "wallet" ? "View wallet" : "Manage subscription"}
                    </Link>
                  )}
                  {!note.read_at && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate([note.id])}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!page}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="text-sm">Page {page + 1}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={!query.data || query.data.rows.length <= 20}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
