# Adding every issue to the list: verification review, 2027-01-01

Codex, read-only, over `4e88d692..06e01889`. Its four findings are fixed in the commit that adds this file.

**Not ready for staging.** Two paths can still lose a live link’s key. I also found a missing issue count and a retry loop that can leave the setting waiting indefinitely.

Static, read-only review of `4e88d692..06e01889`. No tests or staging operations run.

## Original findings

Paths below are relative to `apps/web/src/`.

| # | Verdict | Evidence |
|---|---|---|
| 1 | **Not fully fixed** | `short/many.ts:52–58,68–83` checks the individual row after unlisting, but an inconclusive successful response can still drop the key. |
| 2 | **Not fully fixed** | `short/client.ts:216–220`, `short/many.ts:197–206` correctly reserve before timestamping each attempt. The server still permits a delayed commit after settlement. |
| 3 | **Fixed** | `short/many.ts:30,69–72` requires both slug and ciphertext digest. |
| 4 | **Fixed** | `short/server.ts:401–402,412–413` checks expiry in both guards, including null-safe SQL equality. |
| 5 | **Not fully fixed** | `studio/short/link.ts:15,29–32`, `short/many.ts:42–45` share verification and conflict handling, but conflicted unheld issues disappear from the count. |
| 6 | **Fixed** | `studio/short/ListSetting.svelte:132–140` invalidates prepared batches and schedules a recount on relevant storage events. |
| 7 | **Fixed within the accepted scope** | `studio/short/ListSetting.svelte:65–80,123–127,150–157`, `short/many.ts:194–198` check nonce readiness before signing and refresh stale nonces. |

## Remaining defects

**High — A truncated row response deletes a live link’s key.**  
`short/client.ts:40–42`, `short/many.ts:54–57,80–81`

- **Trigger:** A creation lands, its answer is lost, and the link is absent from the list. After six minutes the individual GET returns HTTP 200, but reading or parsing its body fails.
- **Result:** `ask()` substitutes `{}`. `rowOf()` classifies that as `gone`, and settlement deletes the only saved key.
- **Smallest fix:** Validate the row response before deciding. Treat malformed, incomplete or unreadable responses as inconclusive. Drop only on definitive absence, expiry, or a valid incompatible row.

**High — A write can commit after Studio has discarded its key.**  
`short/server.ts:643–645,658–671`, `short/many.ts:74–81`

- **Trigger:** A write reaches the Worker shortly before nonce expiry. Authorization or database work stalls past the six-minute settlement deadline. Another tab reads the still-absent row and drops the key.
- **Result:** The transaction’s nonce guard compares expiry against the timestamp captured at request processing, so the delayed transaction can still insert the live link.
- **Smallest fix:** Check nonce expiry against the database clock inside the atomic write guard. Keep the preliminary check.

**Medium — A conflicted issue held only by number is neither offered nor explained.**  
`reader/short-listing.ts:38–52`, `short/many.ts:43–45`, `studio/short/ListSetting.svelte:205–208`

- **Trigger:** Two verified entries claim sequence 2 with different hashes. This browser knows issue 2 only by number.
- **Result:** `Listing` suppresses both entries but retains the sequence claim. `lacks()` excludes issue 2 from `left`. If everything else is listed, Studio says every issue is in the list.
- **Smallest fix:** For unheld issues, subtract only sequence numbers represented by visible entries. Keep `claims()` for deciding whether a held edition can safely be offered.

**Medium — A slow recount can leave the setting waiting forever.**  
`studio/short/ListSetting.svelte:93–106,113–127`

- **Trigger:** The setting is waiting, six minutes have elapsed, and each complete list read and shelf lookup takes longer than 30 seconds.
- **Result:** Every timer tick starts another recount and increments `turn`. Each preceding recount becomes stale before reaching settlement. The waiting message never clears, even with successful responses.
- **Smallest fix:** Allow only one timer-driven recount in flight. Schedule the next retry after it finishes, while preserving invalidation for actual storage changes.

## Seven weak tests

All seven original weaknesses have targeted coverage in the diff, by static inspection.

| Rule | Revised evidence |
|---|---|
| Verify all fifty proofs | `tests/unit/short-many.test.ts:295–298` |
| Valid size-51 tree and path | `tests/unit/short-many.test.ts:350–355` |
| Independent slug and digest commitments | `tests/unit/short-many.test.ts:374–382` |
| Setting through nonce expiry and refresh | `tests/e2e/short.ts:439–455` |
| Exclusion of listed editions | `tests/unit/short-many.test.ts:572–594` |
| Submit the remaining ten issues | `tests/unit/short-many.test.ts:636–645` |
| Genuine differing signing-key histories | `tests/unit/short-many.test.ts:660–675` |

I found no additional traced path where the signed batch contains more items than the button counted. The accepted single-issue nonce wait and post-tap SHA-256 are excluded.

**Not ready for staging.**
