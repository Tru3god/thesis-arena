# Profile subscription interface

Requires the already applied Inner Thesians and protected publishing migrations. No new SQL, secrets or wallet authorization is needed. Merge and allow Lovable to sync.

- On your profile, open **Subscription settings** and save your monthly USDC price. The existing database RPC derives the creator from the authenticated session. Prices are $0.10–$10,000 with up to five decimals for an exact 90/10 split. New prices create immutable plans; previous agreed plans remain intact.
- On another profile, **Subscribe** appears beside **Tip USDC**. The dialog shows the actual latest plan and clearly states checkout and automatic renewals are not available. Its checkout button remains disabled. No money moves and no membership is created.
- The public **Inner Thesians** count appears beside followers/following, refreshed from paid periods. Counts show a dash on errors rather than inventing zero.
- Click the count to open the member list. The authenticated caller’s existing RPC enforces active membership, including for creators; only public identity fields are returned. The list is paginated, refreshed, hidden while rechecking, scoped to the viewer and discarded when unmounted. Signing out hides it.

Verify saving and revisiting your price, another user’s price display, public counts, and denied list access as a visitor/non-subscriber. Existing database tests cover active subscriber access and cancellation; do not insert fake members into production.

Next: verified one-time Premium unlock and initial subscription checkout, then restricted recurring authorization, cancellation controls and the renewal scheduler. This interface does not claim automatic billing is operational.
