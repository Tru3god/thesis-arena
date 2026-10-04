import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { followListInput, type FollowListPerson } from "./follow-list-input";
export async function readFollowList(client: SupabaseClient<Database>, input: unknown) {
  const data = followListInput.parse(input);
  const owner = data.kind === "followers" ? "following_id" : "follower_id";
  const person = data.kind === "followers" ? "follower_id" : "following_id";
  // Existing composite indexes cover both directions. ID order is stable even
  // when profile usernames change, and reads only fetch one bounded page.
  const result = await client
    .from("profile_follows")
    .select("follower_id,following_id")
    .eq(owner, data.userId)
    .order(person)
    .range(data.page * 20, data.page * 20 + 20);
  if (result.error) throw new Error("Could not load this follow list. Please retry.");
  const ids = (result.data ?? []).slice(0, 20).map((row) => row[person]);
  if (!ids.length) return { people: [] as FollowListPerson[], hasMore: false };
  const profiles = await client
    .from("profiles")
    .select("id,username,display_name,avatar_url")
    .in("id", ids);
  if (profiles.error) throw new Error("Could not load people in this list. Please retry.");
  const people = new Map((profiles.data ?? []).map((profile) => [profile.id, profile]));
  if (ids.some((id) => !people.has(id)))
    throw new Error("A profile could not be loaded. Please refresh this list.");
  return { people: ids.map((id) => people.get(id)!), hasMore: (result.data?.length ?? 0) > 20 };
}
