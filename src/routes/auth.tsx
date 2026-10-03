import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { SiteLayout } from "@/components/thesis-ui";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { useSession } from "@/hooks/use-session";

const safePath = (p: unknown) =>
  typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && !/[\\\r\n]/.test(p)
    ? p
    : "/";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>) => ({ next: safePath(s["next"]) }),
  head: () => ({
    meta: [
      { title: "Sign in — THESIS" },
      {
        name: "description",
        content: "Sign in to vote, comment and publish your crypto theses on THESIS.",
      },
      { property: "og:title", content: "Sign in — THESIS" },
      { property: "og:description", content: "Join the open arena for crypto ideas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

const usernameSchema = z
  .string()
  .regex(/^[a-z0-9_]{3,24}$/, "Use 3–24 lowercase letters, numbers or underscores.");

function AuthPage() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const { user, profile, ready, setProfile, error: sessionError, retry } = useSession();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const res =
        mode === "in"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({
              email,
              password,
              options: {
                emailRedirectTo: `${window.location.origin}/auth?next=${encodeURIComponent(next)}`,
              },
            });
      if (res.error) return setError(res.error.message);
      if (mode === "up" && !res.data.session)
        setInfo("Check your inbox to confirm your email, then sign in.");
    } catch {
      setError("Could not connect. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function google() {
    setError("");
    setBusy(true);
    try {
      const r = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: `${window.location.origin}/auth?next=${encodeURIComponent(next)}`,
      });
      if (r?.error) setError(r.error.message ?? "Google sign-in failed.");
    } catch {
      setError("Google sign-in failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function createProfile(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!user || busy || sessionError) return;
    const parsed = usernameSchema.safeParse(username.trim());
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    const display = name.trim().slice(0, 60) || parsed.data;
    setBusy(true);
    try {
      const values = { username: parsed.data, display_name: display };
      const query = profile
        ? supabase
            .from("profiles")
            .update({ ...values, onboarding_completed: true })
            .eq("id", user.id)
        : supabase.from("profiles").insert({ id: user.id, ...values });
      const { data, error: err } = await query.select("*").single();
      if (err)
        return setError(
          err.code === "23505" ? "That username is taken." : "Could not create your profile.",
        );
      if (!data) return setError("Could not create your profile.");
      setProfile(data);
      await navigate({ to: next });
    } catch {
      setError("Could not create your profile. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SiteLayout>
      <div className="container-wide auth-page">
        <span className="eyebrow">HAVE A THESIS.</span>
        {!ready ? (
          <p className="quiet-copy">Loading…</p>
        ) : sessionError ? (
          <div role="alert">
            <p>{sessionError}</p>
            <Button onClick={retry}>Try again</Button>
          </div>
        ) : user && profile && profile.onboarding_completed !== false ? (
          <>
            <h1>YOU’RE IN.</h1>
            <p className="quiet-copy">Signed in as @{profile.username}.</p>
            <div className="auth-actions">
              <Button onClick={() => navigate({ to: next })}>Continue</Button>
              <Button variant="outline" onClick={() => supabase.auth.signOut()}>
                Sign out
              </Button>
            </div>
          </>
        ) : user ? (
          <>
            <h1>CLAIM YOUR NAME.</h1>
            <form onSubmit={createProfile} className="auth-form">
              <label htmlFor="u">USERNAME</label>
              <input
                id="u"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
                maxLength={24}
                required
              />
              <label htmlFor="n">DISPLAY NAME</label>
              <input id="n" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              {error && <p className="form-error">{error}</p>}
              <Button type="submit" disabled={busy}>
                Create profile
              </Button>
            </form>
          </>
        ) : (
          <>
            <h1>{mode === "in" ? "SIGN IN." : "JOIN THESIS."}</h1>
            <form onSubmit={submit} className="auth-form">
              <label htmlFor="e">EMAIL</label>
              <input
                id="e"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                maxLength={255}
              />
              <label htmlFor="p">PASSWORD</label>
              <input
                id="p"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                maxLength={72}
              />
              {error && <p className="form-error">{error}</p>}
              {info && <p className="quiet-copy">{info}</p>}
              <Button type="submit" disabled={busy}>
                {mode === "in" ? "Sign in" : "Create account"}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={google}>
                Continue with Google
              </Button>
              <button
                type="button"
                className="auth-switch"
                onClick={() => {
                  setMode(mode === "in" ? "up" : "in");
                  setError("");
                }}
              >
                {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
              </button>
            </form>
          </>
        )}
      </div>
    </SiteLayout>
  );
}
