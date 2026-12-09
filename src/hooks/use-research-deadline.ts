import { useEffect, useState } from "react";

/** Deadline status updates even when a request stays open across its deadline. */
export function useResearchDeadline(deadline: string) {
  const end = Date.parse(deadline);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (Number.isFinite(end) && end > time)
        timer = setTimeout(refresh, Math.min(end - time, 2147483647));
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [end]);
  return Number.isFinite(end) && now >= end;
}
