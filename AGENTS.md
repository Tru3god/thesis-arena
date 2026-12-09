<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

- Keep demo thesis content and browser-local interactions in a shared client-safe data module; this makes the visual prototype usable without pretending browser-local content is a shared community service.
- Keep route pages thin and reuse the shared site shell, thesis cards, and feed; this preserves a consistent editorial experience across the first-release surfaces.
- Keep wallet connection feedback in a browser-safe presentation component; delayed and offline states must not change authentication or start wallet creation automatically.

- Production Supabase is the independently owned project `srjausujcfoyoxypgbaj`. Read `docs/live-backend.md` before backend deployment; older Lovable restore notes are historical. Do not restore a backup over live records or activate draft PR #94 as part of backend maintenance.

- Before implementing a UI change, show a visual preview and wait for the user to approve it. Carry the approved design into implementation; show another preview before materially changing that design.
