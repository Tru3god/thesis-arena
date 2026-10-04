import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { reviewerQuery } from "@/lib/resolution.functions";
/** Only mounted for the signed-in profile owner; the server rechecks access. */
export function ReviewerQueueLink({ userId }: { userId: string }) {
  const role = useQuery(reviewerQuery(userId));
  return role.data === true ? <Link to="/review">Independent review queue</Link> : null;
}
