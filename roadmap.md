- [x] First-release visual foundation and responsive navigation
- [x] Demo thesis feed, exploration, thesis creation and shareable details
- [x] Profile and leaderboard foundation without fabricated performance
- [x] Optional supporting-evidence links when making a thesis, shown on the thesis page
- [x] Success notification after a thesis is submitted

- [x] Connected accounts and username onboarding using Supabase Auth
- [x] Authenticated publishing to the existing database with a durable thesis URL
- [x] Database-backed community feeds and signed-in profile records
- [x] Browser demos retained separately, including legacy local thesis URLs
- [x] Shared session state, comment-count correction and publishing regression tests
- [x] Automated type checking, tests and production build checks for pull requests

- Next: verify authenticated journeys against a development database; add database policy tests, moderation and abuse controls, pagination, and profile editing.
- Later: general thesis types, auditable prediction resolution, verified rankings and explicit thesis battles.

## Newly specified features

- [ ] Wallet loading, connection and recovery feedback without authentication or signing-key changes.

- [ ] Profile Sharing & Profile Cards: canonical `/profile/{username}` URLs with legacy-route compatibility, Copy Link/native Share, and downloadable owner-specific cards with PFP, username, bio and URL-only QR.
- [ ] Unique Thesis View Tracking: persistent viewer IDs, atomic per-thesis deduplication, private events, and real public aggregate counts across cards and detail.

See [the sharing and views specification](docs/SHARING_AND_VIEWS_SPEC.md) for acceptance criteria and implementation order. These entries describe planned work, not deployed functionality.
