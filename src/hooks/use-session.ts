import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type Profile = {
  id: string;
  username: string;
  display_name: string;
  onboarding_completed?: boolean;
  avatar_url?: string | null;
  bio?: string | null;
  created_at?: string;
};

type SessionState = {
  user: User | null;
  profile: Profile | null;
  ready: boolean;
  error: string;
  setProfile: (profile: Profile) => void;
  retry: () => void;
};
const SessionContext = createContext<SessionState | null>(null);

/** A single browser session. Request generations discard stale account/profile results. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const currentUser = useRef<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const load = async (nextUser: User | null, request: number) => {
      if (!active || request !== generation.current) return;
      currentUser.current = nextUser?.id ?? null;
      setUser(nextUser);
      setProfile(null);
      setReady(false);
      setError("");
      try {
        if (nextUser) {
          const result = await supabase
            .from("profiles")
            .select("*")
            .eq("id", nextUser.id)
            .maybeSingle();
          if (!active || request !== generation.current) return;
          if (result.error) throw result.error;
          setProfile(result.data);
        }
      } catch {
        if (active && request === generation.current)
          setError("Could not load your profile. Please try again.");
      } finally {
        if (active && request === generation.current) setReady(true);
      }
    };
    const initial = ++generation.current;
    void supabase.auth
      .getUser()
      .then(({ data, error: authError }) => {
        if (authError && active && initial === generation.current) {
          if (authError.name !== "AuthSessionMissingError")
            setError("Could not verify your session. Please try again.");
          setReady(true);
          return;
        }
        void load(data.user, initial);
      })
      .catch(() => {
        if (active && initial === generation.current) {
          setError("Could not verify your session. Please try again.");
          setReady(true);
        }
      });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) return;
      const request = ++generation.current;
      currentUser.current = session?.user.id ?? null;
      setUser(session?.user ?? null);
      setProfile(null);
      setReady(false);
      // Defer Supabase queries until outside the auth callback.
      const timer = setTimeout(() => {
        timers.delete(timer);
        void load(session?.user ?? null, request);
      }, 0);
      timers.add(timer);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
      timers.forEach(clearTimeout);
    };
  }, [attempt]);

  const acceptProfile = (nextProfile: Profile) => {
    if (nextProfile.id !== currentUser.current) return;
    generation.current++;
    setProfile(nextProfile);
    setReady(true);
    setError("");
  };
  return createElement(
    SessionContext.Provider,
    {
      value: {
        user,
        profile,
        ready,
        error,
        setProfile: acceptProfile,
        retry: () => setAttempt((value) => value + 1),
      },
    },
    children,
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used inside SessionProvider");
  return session;
}
