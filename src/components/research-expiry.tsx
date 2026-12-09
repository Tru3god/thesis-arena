import { useResearchDeadline } from "@/hooks/use-research-deadline";

export function ResearchExpiry({ deadline }: { deadline: string }) {
  const expired = useResearchDeadline(deadline);
  return expired ? <span className="research-expired-badge">Expired</span> : null;
}
