import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/thesis-ui";
import {
  avatarPath,
  AVATAR_BUCKET,
  profileInputSchema,
  validateAvatarFile,
  type PublicProfile,
} from "@/lib/profile-input";
import { uploadAvatar } from "@/lib/avatar-upload";
import { editProfile } from "@/lib/profile.functions";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";

export function ProfileEditor({
  profile,
  onSaved,
  onCancel,
}: {
  profile: PublicProfile;
  onSaved: (username: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { setProfile } = useSession();
  const [username, setUsername] = useState(profile.username);
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [label, setLabel] = useState(profile.research_label ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const input = profileInputSchema.safeParse({
      username,
      display_name: displayName,
      bio,
      research_label: label || null,
      avatar_url: remove ? null : profile.avatar_url,
    });
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Check your profile details.");
      return;
    }
    setBusy(true);
    setError("");
    let uploaded: { path: string; url: string } | null = null;
    let committed = false;
    try {
      if (file) uploaded = await uploadAvatar(file, profile.id);
      const updated = await editProfile({
        data: { ...input.data, avatar_url: uploaded?.url ?? input.data.avatar_url },
      });
      committed = true;
      setProfile(updated);
      // Remove a replaced object only AFTER the profile references its replacement.
      const projectUrl = import.meta.env["VITE_SUPABASE_URL"] ?? "";
      const old = avatarPath(profile.avatar_url, profile.id, projectUrl);
      if (old && updated.avatar_url !== profile.avatar_url) {
        // Cleanup failure does not roll back a successfully saved profile.
        const cleanup = await supabase.storage
          .from(AVATAR_BUCKET)
          .remove([old])
          .catch(() => ({ error: true }));
        if (cleanup.error) console.warn("Previous avatar cleanup will need retrying.");
      }
      await onSaved(updated.username);
    } catch (cause) {
      if (uploaded && !committed) {
        // A lost response can hide a successful commit. Keep the object unless
        // a fresh account read confirms it is not the current profile picture.
        const current = await Promise.resolve(
          supabase.from("profiles").select("avatar_url").eq("id", profile.id).maybeSingle(),
        ).catch(() => null);
        if (current && !current.error && current.data && current.data.avatar_url !== uploaded.url)
          await supabase.storage
            .from(AVATAR_BUCKET)
            .remove([uploaded.path])
            .catch(() => undefined);
      }
      setError(cause instanceof Error ? cause.message : "Could not save your profile.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="profile-editor" onSubmit={save} aria-label="Edit profile">
      <div className="profile-edit-heading">
        <h2>EDIT YOUR PROFILE.</h2>
        <p>Your photo, name and biography are public.</p>
      </div>
      <fieldset disabled={busy}>
        <div className="profile-photo-edit">
          <Avatar
            name={displayName || profile.display_name}
            src={remove ? null : profile.avatar_url}
            size="large"
          />
          <div>
            <label htmlFor="profile-photo">PROFILE PICTURE</label>
            <input
              id="profile-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const candidate = e.target.files?.[0];
                setError("");
                if (!candidate) {
                  setFile(null);
                  return;
                }
                try {
                  validateAvatarFile(candidate);
                  setFile(candidate);
                  setRemove(false);
                } catch (cause) {
                  setError((cause as Error).message);
                  setFile(null);
                  e.target.value = "";
                }
              }}
            />
            <p>JPG, PNG or WebP · Up to 2 MB{file ? ` · ${file.name}` : ""}</p>
            {profile.avatar_url && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRemove(true);
                  setFile(null);
                }}
              >
                Remove picture
              </Button>
            )}
          </div>
        </div>
        <label>
          RESEARCH IDENTITY (OPTIONAL)
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={80}
            placeholder="Web3 researcher · Creator · Trader"
          />
        </label>
        <div className="profile-edit-grid">
          <div>
            <label htmlFor="profile-username">USERNAME</label>
            <input
              id="profile-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              minLength={3}
              maxLength={24}
              required
              autoComplete="username"
            />
            <p>
              Your public URL: /profile/{username.trim().toLowerCase() || "username"}. Changing it
              changes your link.
            </p>
          </div>
          <div>
            <label htmlFor="profile-display">DISPLAY NAME</label>
            <input
              id="profile-display"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={60}
              required
            />
          </div>
        </div>
        <label htmlFor="profile-bio">BIOGRAPHY</label>
        <textarea
          id="profile-bio"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={280}
          rows={3}
        />
        <p>{bio.length}/280 characters</p>
        {error && (
          <p role="alert" className="profile-error">
            {error}
          </p>
        )}
        <div className="auth-actions">
          <Button type="submit">{busy ? "Saving…" : "Save profile"}</Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
