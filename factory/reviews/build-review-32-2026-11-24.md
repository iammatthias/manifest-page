# Build review 32: the switch to value format 8 under the PRF-derived key (2026-11-24)

Reviewer: a non-author agent, model `claude-opus-5-5`, run as an independent adversarial review. I wrote none of section 32, the commits under review or the earlier reviews.

Under review: `5b7491e0` on main, with `3e4c41ac` and `59f314dd` beneath it (`git diff 23ac7892 5b7491e0`, plus `git show` of the two earlier units). Design read: `factory/protocol-v2/DESIGN.md` 32.19 to 32.21 in full, the head of `factory/reviews/design-review-32c-2026-11-24.md`, and `factory/worker-brief.md`.

Evidence classes. **RAN** means I ran it in a scratch clone at `5b7491e0` (Bun, software keys, synthetic PRF outputs). **REASONED** means read from the code and not run. No finding here comes from a device, a provider, Safari or a browser journey.

## Verdict

R4-2 is closed in the built code, and I found no variant that reopens it. A party that can write the stored value and cannot evaluate the passkey's PRF gets nothing listed, marked vouched or made signable. Every path that takes content from a value goes through `openValue` under a key derived from the read's own PRF result. That holds for core's merge (`packages/core/src/v2/merge-value.ts:223`), sign-in (`apps/web/src/studio/read.ts:212`) and the verdict probe (`read.ts:57`). No other reader of a value body exists in `apps/web/src`, `packages/core/src`, `packages/adapters-browser/src` or `packages/cli/src`. A backup carries no vouch on export (`packages/core/src/backup/export.ts:140`) or on import (`backup/logs.ts:172`).

I found no critical or high finding. There is one medium: a save to a passkey other than the one the browser signs with writes over a value that core refused to take whole. It does this in the same tap, with nothing on the screen, and it can undo a retirement on that passkey's copy. I reproduced the core half (below). It is not a planting path. It goes against MP2-202 and the write discipline of 32.16, and it sits on the incident-response flow that D5 tells a person to follow after a theft.

## Findings, most severe first

### M1. Medium. Core half RAN, Studio half REASONED. "Save" beside a non-signing passkey writes over bytes this browser refused to take, and can restore a retired key on that passkey's copy

**The sequence.**

1. Browser A signs with K1. The person adds K2 in A, and the Passkeys dialog keeps "Save" beside K2. The save was left unfinished, or K2 went stale after a publish with K1 (prompt table, 32.21).
2. Browser B is another device of the person, holding the history with K2. B retires K1 (D5: "the only end is to delete that passkey") and saves to K2. K2's copy now holds a history in which only K2 is active.
3. In A's still-open tab, the person taps "Save" beside K2. `armSave`'s tap reads K2 through `readOwn(profile, author, null, assertion)` (`apps/web/src/studio/credentials.ts:272-273`).
   - The tag verifies, so the verdict is `vouched` with `write: true`.
   - Core finds a history that retires A's signing key, `keyHistory: 'retires-this-key'`, and sets the copy to `ahead`.
4. The same tap then calls `prepareSaveTo` and chains `writeOnly` (`credentials.ts:274-279`). It does not look at what the read returned.
5. Core offers the write. `sessionFor` applies the `ahead` rule only to the passkey this browser signs with (`packages/core/src/v2/value.ts:316`), and `prepareSave` leaves the copy state alone for any other passkey (`packages/core/src/v2/publication.ts:261-267`).
6. A's state, with K1 active, is written over K2's value. A fresh browser that signs in with K2 then takes a history in which K1 is active again.

**What I ran.** `packages/core/test/v2/br32.test.ts` was written in the clone and is not committed. It uses `twoKeys`, a second browser and `retire`, all from the existing support. It printed:

- A's read of K2: `outcome: nothing-new, keyHistory: retires-this-key, passkey: ahead`
- A's `value.prepareSave` to K2 after that read: `ceremony: save, write: true`
- K2's active keys after A's save: `[K1, K2]`
- A fresh browser via K2: `merged [K1, K2]`

The Studio half is reasoned from `credentials.ts:270-279`. It was not driven in a browser.

**Who is hurt, and how far.**

- Not planted content. Every byte written is A's own honest state.
- A retirement made elsewhere is erased from the staying passkey's copy. That copy is where a retirement travels (N3, moved into D5 by 32.20).
- Any `diverged` history and any publication core could not relate (`needs`, `unrelated`) on that passkey's copy is overwritten the same way.
- The stolen-K1 attacker still needs the person to tap K1 in a browser that reads it.

**Before this commit.** The save to a new passkey did not read at all, so this is not a regression. The commit message's "No write is prepared without the host's read of that passkey" is true. But the read's answer does not gate the write.

**What would close it.**

- Core: refuse a save to any passkey whose last read in this session left the copy `ahead`. This needs the copy state, or at least the refusal, kept per credential, since the row's `passkey` is one value for all of them (`merge-value.ts:222` sets it from whichever active passkey was read).
- Studio: `armSave`'s tap applies act.ts's `stops` to the read before chaining.

A regression test is the run above with `expect(save.data.ceremony).toBeNull()`.

### L1. Low. REASONED. A failed merge is read as "nothing to take", and the chained write goes over the bytes

`read.ts:140-145` catches any error from `value.merge` and returns `nothing(judged)`. The verdict is kept (`vouched`, `write: true`) and `outcome` is null.

- The session's basis was already set to those bytes' name (`read.ts:89`).
- act.ts's `stops` (`apps/web/src/studio/act.ts:60-67`) does not stop on `outcome: null`, so the act prepares and writes.
- Core's copy state stays as it was before the read, for example `current`.
- A transient store failure inside the merge, such as a commit conflict from another tab in `settle`, therefore ends with a write over a value whose content was never taken.

The catch existed before this commit (`23ac7892:apps/web/src/studio/gate.ts:170`). What is new is the one-tap read-then-write chain behind it. Fix: treat a thrown merge as `stops`, or record it as `refused`.

### L2. Low. RAN (grep) and REASONED. `trust-M2` part 3 lost the only journey for `retires-this-key`

Part 3 now reads the retiring value through K0 itself. So it reaches `passkey-retired` (`packages/protocol/src/v2/value.ts`, the `readBy` step in `openValue`) and never reaches `retires-this-key`.

`retires-this-key` is still reachable, by a read through a passkey that stays while the history retires the signing key. That is M1's path. The search for `keep-history` and `retires-this-key` found:

- `tests/e2e/trust-M2.ts` and `tests/unit/unread.test.ts`;
- the core tests `trust-history.test.ts:146-181` and `credential.test.ts:123`. These cover the own passkey's `prepareSave` answering null, and never a save to the passkey that was read.

So real coverage is lost. The journey that showed the line, "Keep this passkey" and its "Save" is gone, and the case that is now reachable (M1) has no test at any level.

### L3. Low. REASONED. Two smaller gaps

- **The commit's session check comes after the passkey write.** `committedWrite` (`value.ts:356-362`) refuses `session-changed` only once the passkey has taken the bytes. Two tabs can race in the time a BroadcastChannel message takes. Tab A seals under session S1 before it hears tab B's read S2, and its write goes over B's. A's commit is then refused, and the copy is marked stale. This is the same window N1's withdrawal had, since that also waited for the message. It is not new.
- **"Keep these" is not gated by the verdict.** PasskeyChoice's "Keep these" and "Keep this passkey" (`apps/web/src/studio/PasskeyChoice.svelte`, `keep()`) are not filtered by `replaceOffered`, and they call `noteReplaced` on `identityIds[0]`. The row's `unread` can come from a read of another passkey, because the copy state is one row. A "Keep" chosen over passkey Y's diverged history can then unlock writes to X after X's own read said `withheld`. That is possible only for verdicts that are not wrong-key, such as `newer-format`, because wrong-key verdicts show WrongKey instead. I reasoned this and did not trace it in a browser.

## The named items

1. **Session boundary (departure 2): holds.** Each guard binds the write to one session:
   - The tap check binds the write to the session id and to the armed credential (`apps/web/src/studio/session.ts:342-347`).
   - The seal uses only the key held for that session id (`session.ts:350-355`). A key is held per tab and dropped on any other id (`session.ts:245-250`).
   - Core prepares only under a snapshot for exactly that credential and active key (`value.ts:314-322`).
   - The commit refuses another session (`value.ts:359`).
   - A write with no session change still needs `memory.id === write.session`. A read in any tab draws a new id, and the other tabs drop their key on hearing it.

   I found no sequence that seals a write prepared under one session with another session's key, or that commits it under another. What remains is the cross-tab message latency of L3, which N1 also had.

2. **`checkReadAssertion`: holds.**
   - It is called from two places only: `verifyUnlock` (`apps/web/src/studio/gate.ts:97`) and `readDiscoveryAssertion` (`packages/protocol/src/recover.ts:236`).
   - Both check reads whose challenge is 32 random bytes drawn in the tab (`apps/web/src/studio/passkey.ts:319`), so no read assertion can answer a proof's challenge.
   - The signature is still verified over the whole authenticator data.
   - Recovery's kept epoch-0 approval comes from a separate `prove` call through `armProof`, which has no extensions, and is verified by the strict path.
   - No kept proof, signing path or link reaches the looser check.

3. **"Taken whole": holds in core for the passkey this browser signs with, and fails for any other passkey (M1).**
   - `remember` adds a name to `seen` only when it was taken whole (`packages/core/src/v2/lineage.ts:37-43`), and `valuesAfter` keeps `taken` false for a value left `ahead` (`merge-value.ts:238`). So `rolled-back` always means "already held".
   - The paths that still write over bytes never taken are M1 (a save to a non-signing passkey) and L1 (a failed merge).

4. **`trust-M2` part 3: real coverage is lost (L2).**

5. **Core's "unsigned input" twins sealed by a key holder: not vacuous. RAN.**
   - The mutation: `unsignedOf` was made to always return null (`packages/core/src/v2/unsigned.ts:61`, `|| true`).
   - The suites run against it: `trust-unsigned`, `covers`, `trust-deletions`, `trust-close`, `trust-stubs` and `trust-revision`.
   - The result: 31 tests failed, among them every "a key holder's value with no vouch" and "through a key holder (sealedBy)" case.

   The footing is also honest, not only the party of 32.19 part 6. A device that holds a head unsigned, for example from a restored file, writes `vouchers: null` for it under its own key (`packages/core/src/v2/standing.ts:40-44`), so that body is one an honest writer makes.

6. **PRF handling: holds.**
   - **Where PRF is asked.** Only `createExtensions` and `readExtensions` carry `prf` (`apps/web/src/studio/passkey-value.ts:48,87`). Signing calls use `extensions: {}` (`passkey.ts:108,265`), and the account close uses `closeReadExtensions`, which has no `prf` (`passkey-value.ts:90`). Every `get()` and `create()` is in `passkey.ts`, apart from the add-passkey `create()` in `credentials.ts:165`, which uses `createExtensions`.
   - **The derived key.** It is imported and derived non-extractable (`packages/protocol/src/v2/value-key.ts:57-66`) and held in a tab variable only (`session.ts:228`). The PRF bytes are dropped at `read.ts:72`. The creation's bytes are derived at once (`passkey.ts:408`). No log line names them, and I found no `toJSON`.
   - **The pin.** It is only ever set to a key this browser derived (`apps/web/src/studio/pin.ts:68-80`), and the blob writer cannot reach it.
   - **"Replace anyway".** `judge` returns `warned` only under a confirmed pin (`pin.ts:49`). Under C1 a provisional pin is rewritten to the read key as provisional, which gives `other-key` and `withheld`. `replaceOffered` excludes `other-key` and `key-changed` (`apps/web/src/studio/wrong-key.ts:67`), and the account menu's "Replace on passkey" requires it (`apps/web/src/studio/Home.svelte:733`). So "Replace anyway" cannot be reached under a provisional pin. The one ungated choice is "Keep" (L3).

7. **Anything else critical or high: none found.**
   - The two-origin model, the Worker, `/usage` and links are untouched by this diff. The only build change is the side-effect marker in `apps/web/astro.config.ts`.
   - No call that `/usage` verifies carries PRF.
   - A backup strips the vouch on export and sets it to null on import, and `planLogs` now compares against `signedHead`, so a restore raises no standing.

## What I ran

- I cloned main into my scratchpad at `5b7491e0` and ran `bun install --frozen-lockfile` and `bun run test`. Every suite passed (exit 0).
- `bun test test/v2/br32.test.ts` in `packages/core`: the M1 reproduction, output quoted above.
- The mutation of `unsignedOf`, run over the six suites named in item 5: 31 failed and 57 passed. The file was restored afterwards.

## Not checked

- No browser journey. I did not run `planted-alone`, `key-k7` or any other e2e script, and did not drive the Passkeys dialog path of M1.
- Nothing on a device, provider, Safari or WebKit.
- `bun run check`, the spec validator and the prompt table.
- I did not read in full: Home.svelte, PublishDialog, SettingsDialog, DeleteAccountDialog, RemoveDialog, BridgeReview, `apps/web/src/studio/held.ts`, `core/v2/merge.ts`, `core/v2/edition.ts` beyond `committedWrite`, and the pack and vector files.
- I did not check the vectors against the model.
- I did not check the C4 whole-bytes comparison in Delete account.
