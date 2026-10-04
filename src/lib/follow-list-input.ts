import { z } from "zod";
export const followListInput = z.object({
  userId: z.string().uuid(),
  kind: z.enum(["followers", "following"]),
  page: z.number().int().min(0).max(100000).default(0),
});
export type FollowListKind = z.infer<typeof followListInput>["kind"];
export type FollowListPerson = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
};
export const followStatusListInput = z.object({ userIds: z.array(z.string().uuid()).max(20) });
