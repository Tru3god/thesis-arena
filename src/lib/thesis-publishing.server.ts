import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publicationExpiry, thesisInputSchema, type ThesisInput } from "./thesis-input";

/** Uses the caller's verified token and RLS, never a service-role client. */
export async function publishRecord(
  client: SupabaseClient<Database>,
  authorId: string,
  input: ThesisInput,
) {
  const data = thesisInputSchema.parse(input);
  const profile = await client.from("profiles").select("id").eq("id", authorId).maybeSingle();
  if (profile.error) throw new Error("Could not verify your profile. Please try again.");
  if (!profile.data) throw new Error("Complete your profile before publishing.");
  const slug = `thesis-${crypto.randomUUID()}`;
  const result = await client
    .from("theses")
    .insert({
      ...data,
      author_id: authorId,
      slug,
      target: data.target || null,
      expires_at: publicationExpiry(data.horizon, new Date()),
    })
    .select("id, slug, created_at")
    .single();
  if (result.error || !result.data)
    throw new Error("Your thesis could not be published. Please try again.");
  return result.data;
}
