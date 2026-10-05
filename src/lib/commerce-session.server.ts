import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
export async function commerceSession(context: {
  userId: string;
  claims: Record<string, unknown>;
  supabase: {
    auth: {
      getUser: (token: string) => Promise<{
        data: { user: { id: string; is_anonymous?: boolean } | null };
        error: unknown;
      }>;
    };
  };
}) {
  const token = getRequest().headers.get("authorization")?.slice(7);
  if (!token) throw new Error("Sign in before verifying a wallet.");
  const r = await context.supabase.auth.getUser(token);
  if (r.error || !r.data.user || r.data.user.id !== context.userId || r.data.user.is_anonymous)
    throw new Error("Sign in again before using wallet verification.");
  return {
    userId: context.userId,
    sessionId: z.string().uuid().parse(context.claims["session_id"]),
  };
}
