import { useEffect, useRef, useState } from "react";
import { Copy, Download, Image as ImageIcon, Share2 } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import type { PublicProfile } from "@/lib/profile-input";
import { generateProfileCard, publicProfileUrl } from "@/lib/profile-share-card";

export function ProfileShare({ profile }: { profile: PublicProfile }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<{ blob: Blob; preview: string } | null>(null);
  const mounted = useRef(true);
  const lock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    setUrl(publicProfileUrl(window.location.origin, profile.username));
    return () => {
      mounted.current = false;
    };
  }, [profile.username]);
  useEffect(
    () => () => {
      if (card) URL.revokeObjectURL(card.preview);
    },
    [card],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Profile link copied.");
    } catch {
      setMessage("Select and copy the profile link below.");
    }
  };
  const share = async () => {
    if (!navigator.share) {
      await copy();
      return;
    }
    try {
      await navigator.share({ title: `@${profile.username} on THESIS`, url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setMessage("Sharing is unavailable. Copy the link below.");
    }
  };
  const generate = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await generateProfileCard(profile, url);
      if (!mounted.current) return;
      setCard({ blob: result.blob, preview: URL.createObjectURL(result.blob) });
      if (profile.avatar_url && !result.avatarIncluded)
        setMessage("Your profile picture could not load. The card uses your initial.");
    } catch (error) {
      if (mounted.current)
        setMessage(
          error instanceof Error ? error.message : "Could not generate the card. Please retry.",
        );
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const file = card
    ? new File([card.blob], `thesis-profile-${profile.username}.png`, { type: "image/png" })
    : null;
  const shareCard = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: `@${profile.username} on THESIS` });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        setMessage("Could not share the image. Download the card instead.");
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Share2 size={16} /> Share profile
      </Button>
      <DialogContent className="profile-share-dialog">
        <DialogTitle>Share @{profile.username}</DialogTitle>
        <DialogDescription>
          Share this public profile or create a card with its profile link.
        </DialogDescription>
        <div className="profile-share-actions">
          <Button variant="outline" disabled={!url} onClick={() => void copy()}>
            <Copy size={16} /> Copy link
          </Button>
          <Button variant="outline" disabled={!url} onClick={() => void share()}>
            <Share2 size={16} /> Share
          </Button>
          <Button disabled={!url || busy} onClick={() => void generate()}>
            <ImageIcon size={16} /> {busy ? "Generating…" : "Generate profile card"}
          </Button>
        </div>
        <label className="profile-share-link">
          Public profile URL
          <input
            aria-label="Public profile URL"
            value={url}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
        {message && <p role="status">{message}</p>}
        {card && (
          <>
            <img
              className="profile-card-preview"
              src={card.preview}
              alt={`Shareable profile card for @${profile.username}, with a QR link to their public profile`}
            />
            <div className="profile-share-actions">
              <Button asChild>
                <a href={card.preview} download={file!.name}>
                  <Download size={16} /> Download image
                </a>
              </Button>
              {typeof navigator !== "undefined" && navigator.canShare?.({ files: [file!] }) && (
                <Button variant="outline" onClick={() => void shareCard()}>
                  <Share2 size={16} /> Share image
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
