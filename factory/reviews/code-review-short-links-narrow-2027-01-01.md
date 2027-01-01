# Short links: narrow review of the fixes, 2027-01-01

Codex, read-only, over `381ee4a2..1dc5d3a3`. Its findings are fixed in e545fe86, except the third: no build with the older storage was ever deployed, so no browser holds links to migrate.

**Not ready for staging.** I traced two ways to lose a live link’s key, an upgrade that hides existing links, and two remaining publication-review defects.

Reviewed `381ee4a2..1dc5d3a3` against DESIGN §34.17. Read-only static review. I did not run tests. Paths below are relative to `apps/web/src/` unless otherwise indicated.

## Verification of the ten defects

| # | Original defect | Verdict | Evidence |
|---|---|---|---|
| 1 | Listed retry uses an ineligible key | Fixed | `short/client.ts:96–100,179–191` — every listed creation restricts signing to the frozen keys. |
| 2 | Concurrent exact retries discard the saved key | Fixed | `short/client.ts:176–201`, `short/server.ts:332–348` — exact retries are gone. |
| 3 | Pending link cannot be removed without export | Fixed | `studio/short/IssueDialog.svelte:46–51,140–160` — saved links and removal are independent of export. |
| 4 | Two tabs overwrite different links | Fixed | `studio/short/kept.ts:7–16,22–30` — distinct slugs have independent storage keys. |
| 5 | Exact retry fails on oversized proof | Fixed | `short/server.ts:332–336` — existing slugs are refused before proof construction, as §34.17 requires. |
| 6 | Old list reappears after removal | Fixed | `reader/short.ts:69–82,200–202` — the failure view clears the expiry timer. |
| 7 | Wrong previously published issue | **Not fully fixed** | `studio/PublishDialog.svelte:257–260,285–288,310–314` — the ordinary repeat path is fixed, but the read-needed fallback can still cross publications. |
| 8 | Standalone reselection loops on stale title | Fixed | `studio/PublishDialog.svelte:278,303–306` — reselection receives the stored title, markdown and revision. |
| 9 | Multi-row responses exceed 1 MB | Fixed | `short/server.ts:609–613,626–638` — the budget includes encoded ciphertext, proof, framing and cursor. |
| 10 | Malformed nonce encoding accepted | Fixed | `short/shape.ts:20–25,46–49,113` — both segments undergo strict decoding and length checks. |

## Remaining and introduced defects

### High — Removing an unconfirmed link can orphan a delayed put

`short/client.ts:188–200` · `studio/short/IssueDialog.svelte:115–124,140–160` · `short/server.ts:332–348,371–375`

- **Trigger** — Tab A saves and sends a put. Before it commits, tab B opens the issue and removes its unconfirmed link. The delete sees no row and returns `not-found`. The original put then commits and its response is lost.
- **Result** — Tab B deletes the only saved key. Tab A returns its unconfirmed object without restoring storage. The server retains a live link that Studio has lost.
- **Smallest fix** — Make removal of an absent, unconfirmed slug atomically prevent a later put for that slug before forgetting its key.

### High — A slug collision destroys an existing saved key

`short/client.ts:179–197` · `studio/short/kept.ts:22–30` · `short/server.ts:332`

- **Trigger** — A new put draws the same words as a link already saved in this account. Cancel the passkey sheet or let the Worker return `slug-taken`.
- **Result** — The pre-sign save overwrites the existing key. Cleanup deletes the replacement too. The original server row remains live.
- **Smallest fix** — Atomically reserve an unused local slug across tabs before saving. Allow cleanup to delete only the creating attempt’s record.

### High — The storage change hides all previously saved links

`studio/short/kept.ts:7–18` · `381ee4a2:apps/web/src/studio/short/kept.ts:11–14,21–25`

- **Trigger** — Open this build in a browser containing links saved by the previous build.
- **Result** — The old account-level array remains on disk. The new reader enumerates only keys with a trailing dot and slug. Neither confirmed nor unanswered links appear in Studio, although their server rows can remain live.
- **Smallest fix** — Migrate the old array into individual records, translating `unanswered` to `unconfirmed`. Remove the old array only after verifying every write.

### Medium — The read-needed fallback can still show another publication’s issue

`studio/PublishDialog.svelte:257–260,285–288,310–314,346–354` · `studio/home.ts:34–42` · `packages/core/src/v2/edition.ts:141–160`

- **Trigger** — Preparation reads publication A’s draft and reaches `read-needed`. Before the fallback reads the shelf, another tab moves the draft to B, where it matches a published issue.
- **Result** — `alreadyPublished()` matches B and returns a boolean. `showLatest()` then displays A’s newest issue and offers its link.
- **Smallest fix** — Bind the fallback match to the expected publication and draft revision. On mismatch, return to publication selection.

### Medium — Reselection can show old content while signing new content

`studio/PublishDialog.svelte:303–306,322–341,632` · `studio/Studio.svelte:254–273` · `studio/EditionCard.svelte:44`

- **Trigger** — Another tab changes the draft’s title and opening paragraphs. The first tab returns to publication selection and chooses standalone again.
- **Result** — `chooseAgain()` refreshes the markdown but retains the original compiled preview nodes. The card displays the new title with the old opening paragraphs while preparation uses the new content.
- **Smallest fix** — Discard stale nodes on revision change and compile the replacement preview from the refreshed draft. Accept asynchronous preview results only for the matching revision.

I found no ordinary passkey cancellation that leaves its newly saved record behind, and no completed signing path that publishes to an unchosen publication. The two key-loss cases above remain release blockers.

**Not ready for staging.**
