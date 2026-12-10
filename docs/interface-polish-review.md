# Interface and copy review

The review covers the shared shell, home/search, explore/feed, thesis editor and detail, profiles/research tabs, sharing cards, authentication, token markets, leaderboard, wallet, earnings, tips, subscriptions, checkout and renewal permissions.

## Implemented

| Surface                 | Change                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared controls         | Compact desktop padding and consistent typography; wrapping labels; 44px touch targets on mobile and coarse pointers.                                                |
| Header                  | Move mobile appearance controls into the navigation menu to leave room for identity and notifications.                                                               |
| Search                  | Replace search syntax explanation with “Search @username or $ticker.”                                                                                                |
| Editor                  | Shorten publication, target, deadline, links and token hints; put optional settlement mechanics in an expandable section. Selected settlement criteria stay visible. |
| Images                  | Show format, number and size limits without incorrectly claiming paid-thesis images become public.                                                                   |
| Profiles and sharing    | Shorter view-count, private-draft and sharing guidance.                                                                                                              |
| Earnings                | Remove duplicated introduction; clearly distinguish historical earnings from spendable wallet balance.                                                               |
| Subscriptions           | Remove obsolete rollout language; retain price limits, 90/10 split, existing-price protection and separate renewal permission.                                       |
| Markets and leaderboard | Shorter outcome caveats without implying live prices prove prediction accuracy.                                                                                      |
| Wallet                  | Shorter balance estimate caption; move indexer/history limitations into expandable details.                                                                          |

## Intentionally retained

Payment amounts, recipient/network details, fees, lifetime-version access rights, cancellation/refund terms, renewal authorization, missing-price warnings, explicit signing confirmations and private-key warnings remain. User-authored research is unchanged. Authentication, wallet operations, permissions, database schema and payment calculations are unchanged.

## Remaining verification

The [10 December release checkpoint](submission-readiness.md) records signed-out
production checks, current build status and authentic screenshots. Actual-phone,
authorised multi-account, sign-out cache, payment and wallet checks remain
separately identified; they are not implied by the visual cleanup or CI results.

Use existing test accounts and isolated development/payment scenarios. This
documentation pass performs no transfers, credential exports, live publishing
or repository-visibility change.
