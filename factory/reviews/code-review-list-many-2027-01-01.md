## Findings

1. **High — `apps/web/src/short/many.ts:47–52`, `server.ts:425–428`**  
   A listed creation lands, its answer is lost, and another authorized client unlists it before settlement. Unlisting leaves the generation unchanged. After six minutes Studio deletes the only saved key to a live short link. This affects both `list-many` and the single-issue sheet. **Fix:** Verify the issue row and ciphertext digest before dropping an absent member. Retain the key if that check is inconclusive.

2. **High — `apps/web/src/short/many.ts:163–175`, `client.ts:187–209`**  
   Studio timestamps an attempt before obtaining its nonce. A delayed nonce request or a slug-collision retry can leave a valid nonce more than six minutes after that timestamp. Another tab can settle and drop the key while the write can still land. **Fix:** Reserve a resolved nonce before saving and timestamp each attempt separately.

3. **High — `apps/web/src/short/many.ts:28,49–51`**  
   A newly chosen slug already belongs to another issue in the same list. The Worker refuses the collision, but the answer is lost. Settlement confirms the new local key solely because the slug appears on the list, even though it opens different ciphertext. Studio subsequently reuses the wrong digest. **Fix:** Match the stored ciphertext digest as well as the slug before confirming.

4. **Medium — `apps/web/src/short/server.ts:393–412,576–586`**  
   An existing item can sign an expiry different from its stored row, including `null`. Both guards accept the matching digest, and the proof retains the contradictory expiry. The stored row still controls server expiry. **Fix:** Compare `expires_at` with the signed leaf expiry using null-safe equality in both guards.

5. **Medium — `apps/web/src/studio/short/link.ts:15–17`, `short/many.ts:29–31`, `reader/short-listing.ts:22–31`**  
   Studio accepts an inspection carrying `verified` even when its status is `content-rejected`, and skips the reader’s content policy. It also counts both hashes when two entries claim the same sequence, although the reader suppresses both. Studio can report every issue listed while the reader omits one. **Fix:** Share the reader’s verification and sequence-conflict handling with Studio.

6. **Medium — `apps/web/src/studio/short/ListSetting.svelte:83–92,103–120`**  
   Two tabs prepare the same missing issues. One adds them successfully. The other retains its prepared button and can create another set of short links for those editions. The same stale button remains available while another tab has an unanswered attempt. **Fix:** Invalidate prepared batches on relevant storage changes and recount before enabling the action again.

7. **Medium — `apps/web/src/studio/short/ListSetting.svelte:103–120`, `short/client.ts:76–103`**  
   After four minutes, during nonce refresh, or following tab suspension, the enabled button can await a network request before opening WebAuthn. The challenge hash is also computed after the tap. **Fix:** Prepare the challenge with a resolved, reserved nonce and disable the action while refreshing it.

## Tests that survive removal of their rule

- `tests/unit/short-many.test.ts:261–285` — Corrupt every sibling hash while preserving its encoding and index. The fifty-item test still passes because it parses proofs without verifying inclusion. Verify every returned proof against the signed root.
- `tests/unit/short-many.test.ts:320–321` — Remove the reader’s maximum-size check. The signed size-51 case still fails because it retains a size-three audit path. Supply a valid size-51 tree and path.
- `tests/unit/short-many.test.ts:352–356` — Remove any one of the slug or two digest commitments consistently from leaf construction. The swapped-proof test still fails because the other fields differ. Change each commitment independently.
- `tests/unit/short-many.test.ts:407–414` — Remove Studio’s nonce prewarming. The test still passes because it explicitly warms the nonce itself. Exercise the setting through nonce expiry and an outstanding refresh.
- `tests/unit/short-many.test.ts:468–475` — Remove the setting’s exclusion of listed editions. The test still passes because it performs that filtering itself.
- `tests/unit/short-many.test.ts:485–497` — Remove the continuation behavior. The test checks only the first batch. Prepare and submit the remainder.
- `tests/unit/short-many.test.ts:499–507` — Remove enforcement of the common signing key at signing time while retaining preparation. Both underlying links actually accept both keys. Use genuine frozen chains with different active-key sets.

Static review of `5921f90d..4e88d692`. No tests or staging operations run. No files changed.

**Not ready for staging.**
