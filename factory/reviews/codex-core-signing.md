# Core signing conformance review

Model: `gpt-6-astra` (runtime turn metadata), effort `ultra`; thread: `01a21982-a762-77d3-839f-d7d0e5eda3d4`.
Candidate: `b0864f2bba959c85954e873c016aaa0057c3b7a4`; reviewed 2026-11-26, with three delegated read-only review lanes on the inherited model.

**Changes requested.** Confirmed one new medium defect and one new low defect, reproduced the earlier medium SC-04, and found that the brief's missing-`covers` commit-refusal assertion does not hold (low, limited to the in-process SDK). No critical/high defect was established in this scope. Passing checks below do not accept a release or close device gates.

All execution used an archive of the candidate at `/private/tmp/manifest-core-signing.70oFxo` (`R` below), not the shared checkout. Software P-256 signers and the real browser storage adapter over in-memory `fake-indexeddb` supplied the journeys. No keychain items, servers, listening ports, deployments or real passkeys were used. Only this report was written in the shared repository; reproduction scripts remain in the temporary snapshot.

Contracts read: the package README/PRD and relevant API/data/policy contracts, DESIGN §§27, 29, 31, v2 API schema/operation catalog and amendments. The candidate also implements §32: its explicit changes to vouched heads and signed-state ordering are identified below, not silently treated as §29 defects. The five named Claude reviews were consulted for overlap; their old findings are not presented as new results.

## Confirmed differences

### CS-01 — Medium — a restore can fail after applying only part of the file

Location: `packages/core/src/backup/import.ts:543` and `:554` (reached through `project.import`). The first transaction imports records, publications and its receipt; a second applies signed closes and removes their publications.

Input/procedure: restore a backup with publication **Gone** into B; in A, sign its close, create/publish **Arrived**, and export a new backup. Preview/apply that file into B. Inject `UnknownError` on the second transaction's first `logs` deletion, after `commitImport` has returned. `review-restore-atomic.ts` uses the public import operation and intercepts only the in-memory IDB write.

Observed: before `{titles:["Gone"],revision:1}`; apply returns `STORAGE_UNAVAILABLE`, diagnostic `unavailable`, resolution `retry`; afterwards `{titles:["Arrived","Gone"],revision:2}`. The newly imported publication remains and the signed close has not applied. This is neither the prior workspace nor the complete restore. It is distinct from release-review B2's ordinary resurrection case and R3-5's edition-delete transaction.

Contract: inherited `spec/API.md:41`, `project.import`: “explicit apply commits atomically”; DESIGN §29.8 requires a counting close in the file to remove that publication with its data. This fails brief item 5's broader atomicity assertion; the signed edition-delete commit itself passes.

### SC-04 — Medium — workspace-wide ceremony exclusion still differs

Location: `packages/core/src/v2/sign.ts:55`, `:66`; `packages/core/src/v2/edition.ts:406`. Held ceremonies belong to each `Publisher` instance, and commit exclusion starts after the caller has obtained its signature.

Input/procedure: two `AuthorService` instances share the same in-memory store/project, each prepares the same draft with writes disabled (`pointerBudget:0`), and both software signers run before either commit. Commit with one request ID. Observed `{peakSignatures:2,signatures:2,samePreparation:false}`; one commit succeeds, the other returns `REQUEST_CONFLICT/request-reused`. The commit protects stored data, but both ceremonies/signatures already occurred.

Contract: `spec/API.md` MP-API-013 requires one active ceremony per workspace and a lease covering preparation through commit. DESIGN §24.12 moves signing to the caller; no explicit withdrawal of workspace coordination was found. This is the still-open earlier SC-04, not a new finding or a claim of lost committed data.

### CS-02 — Low — adoption's revision refusal becomes an internal error

Location: `packages/core/src/v2/adopt.ts:93`, `:100`; refusal originates at `packages/core/src/v2/merge.ts:633`.

Input/procedure: B holds the publisher's history retiring K1 but has never held publication P. Supply P's newest, otherwise valid one-entry link signed by K1 under its earlier history, with head revision **2,147,483,648**. The reader verifies that received history; K1's proof correctly does not count for B. `takeable` correctly refuses P, leaving both `before` and `after` null; adoption dereferences `state.continuation` anyway.

Observed: `publication.adopt` returns `INTERNAL_ERROR`, diagnostic `TypeError`, message `unexpected local failure`, `retryable:false`, resolution `retry`; B lists no publication. Control at **2,147,483,647** returns `adopted`, `stored:true`, standing `unsigned`. No out-of-bound head was stored.

Contract: DESIGN §29.7 MP2-214 explicitly includes adoption and non-counting retired-key proofs; MP-API-003/025 require expected input/continuity refusals to remain structured and actionable. The revision guard holds; its recovery path does not.

### CS-03 — Low — core does not enforce the brief's missing-`covers` refusal

Location: `packages/core/src/v2/sign.ts:66–70`; `packages/core/src/v2/publication.ts:349`; `packages/core/src/v2/edition.ts:445`.

Input/procedure: prepare a normal rename signature, delete `covers` from the returned ceremony object, produce a valid software proof for its unchanged input, and call `ceremony.commit`. Repeat for `edition.prepare`/`edition.publish`. `hold` stores and returns the same mutable object.

Observed: the probe observes `{hasCovers:false,ok:true}` for both commits; publish returns sequence `2`. No ordinary constructor missing `covers` was found. This requires mutation of an SDK response in the same process; it is not a serialized-request bypass or a signature mismatch.

Contract discrepancy: brief item 1 explicitly asks for commit refusal. DESIGN §29.3 item 9 and API `HeadCeremony` require `covers` on head ceremonies, but put the showing door in Studio and explicitly say core signs for any accepting caller. Consequently this is a failed brief assertion/missing runtime invariant, not evidence that the stated Studio display door was bypassed. The owner must reconcile that stronger assertion with the written core trust boundary.

## Checks found correct and scope qualifications

- **1 / head ceremonies:** ordinary publish, sign, signing Save and signed-delete prepares all construct `covers` with the frozen head; 25 coverage tests independently derive settings, all five look members, unsigned entries/deletions, whole publications and piggybacked renames.
- **1 / words:** no new ordinary-flow omission relative to §29.3 item 9 was found. `coverLines` names those changes; a newly requested deletion is the primary act in `ceremony.deletes`, rather than an extra `covers` item.
- **1 / intentional exceptions:** `publication.prepareSign`, signing `value.prepareSave`, `edition.prepare` and `edition.prepareDelete` can sign revision-only movement and reinclude previously signed `made` deletions without a corresponding coverage line; DESIGN §29.7 and §29.13 explicitly record those omissions. Close signatures and authority/key ceremonies are outside the head-only `covers` contract. Thus the brief's literal “every signature/every changed byte” wording is broader than the design.
- **2 / deletion origin:** locally made deletions enter `made` only through the signed commit's `deletesHere`; row marks never become `made`. Cancellation, invalid proof and stale preparation leave that deletion unapplied; direct delete of a covered edition returns `delete-needs-signature`.
- **2 / external rows:** untrusted deleted marks arrive as `pruned`, not local deletions; backup tests reproduce both fresh restore and a restore into a publication held without rows. A file's counting proven deletion is deliberately restored as deleted. Verified/vouched deletions use `signed-deletion`, never `made`.
- **2 / contract qualification:** §29.6 explicitly permits accepted `unsigned.deleted` as a third source beyond proven/made; §32.4 also treats vouched state as signed. The brief's “only made or proven” formulation omits those written exceptions. Tests confirm unsigned deletions require acceptance before signing.
- **3 / bounds:** `takeable` is used at value/link merge and restore planning, checks both head and publication revisions, and takes its +16 allowance from one signed pair. Incoming counting proofs are ordered against held signed state, not a larger unsigned revision; §32.4 explicitly extends that rule to vouched state.
- **4 / forks and adoption:** two browsers each published No. 3 from the shared No. 2. For both value merge and link adoption, equal revision was resolved by lower **raw digest**; B won in the recorded runs, retained No. 3, and A's entry was rebuilt as No. 4 with B3 as predecessor. Both browsers converged to `[Shared 1, Shared 2, B3, A3]`; old No. 3 and new No. 4 links both verified. Republished input was shown before its next signature. Core returned `renumber:{from:3,to:4}`; the actual notice formatter returned **“No. 3 is now No. 4”**. UI wiring was read, not driven in a browser.
- **5 / signing commits:** publish (head, rows, records, receipt, identity), sign/delete (including accepted deletions), close (identity plus removal) and Save each use one `commitLog` for their commit. Browser `ProjectLogs.commitLog` uses one IDB transaction; CLI `commitLog` constructs one next file state and performs one locked replacement. Read-only result construction and a failed-write recovery update are separate, as designed. Whole value merge is deliberately per-publication (§29.7), not one global transaction. Restore differs as CS-01.
- **5 / interrupted delete:** injected failure at the identity write, after queued `put:logs`, `put:logRows`, receipt removal, `made` update and two record removals. Result `STORAGE_UNAVAILABLE`; row stayed live, edition remained, `made=[]`, named deletions `[]`, and protected state before/after SHA-256 both `717bd95ec8142e13eb73dab1da4442bd3595898442ef8e62092db7c391efd1c8`. Only the subsequent recovery transaction marked the copy `stale`. This checks failure inside the transaction, beyond the existing pre-commit-failure test.
- **31 / commitment:** full/partial head checks, all head members, key binding and purpose separation passed 68 targeted protocol tests; synthetic end-to-end core signatures in the preceding journeys verified under the new commitment.

Boundary outputs (`head.revision == publication.revision`, except the mixed-pair check):

| Input | `takeable` |
| --- | --- |
| Unproven 2,147,483,646 / 2,147,483,647, no signed reference | true / true |
| Unproven 2,147,483,648 / 4,294,967,294 / 4,294,967,295, no reference | false / false / false |
| Signed reference pair 2,147,483,648; unproven pair 2,147,483,664 / 2,147,483,665 | true (+16) / false (+17) |
| Head and publication separately near different signed pairs, neither pair covering both | false |
| Counting proof at 4,294,967,295 (`REVISION_MAX`) | true; subsequent preparation refuses revision exhaustion |

## Earlier core findings rerun

These are dispositions of the original inputs, not blanket certification of their subsystems.

| Earlier finding | Disposition and observed evidence |
| --- | --- |
| cce9 F1 | **Now matches:** mismatched fingerprint refuses `key-descriptor`. |
| cce9 F2 | **Now matches:** valid signature with oversized client data refuses `client-data-size` before key import. |
| cce9 F3 | **Now matches:** signed lone surrogate refuses `client-data-malformed`; parser rejects it. |
| cce9 F4, verifier | **Now matches:** absent/truncated attested data and inconsistent credential ID refuse; coherent attested key succeeds. Studio/provider portion not rerun. |
| SC-01 | **Now matches:** mutation during delayed vault read leaves the original frozen binding signed; substituted authority proof refuses. |
| SC-03 | **Now matches:** immutable, single-use approval names exact preparation/output; old gate API replaced. |
| SC-04 | **Still differs:** two active SDK ceremonies/signatures; detailed above. |
| SC-05 | **Now matches** original body omission: URL/file approval views contain the exact short prepared body and matching preparation/commitment. Catalog portion **no longer applies**, removed by amendment. Long-body disclosure not certified. |
| SC-06 | **Now matches:** required founding approval occurs before key creation; refusal/unavailability creates no key. |
| SC-07, core | **Now matches:** failed founding cleans up a partially stored key; cleanup failure returns `key.kind:"remains"` and recovery reference. Actual keychain wrapper not exercised. |
| SC-08 | **Now matches:** malformed vault data in Bun and Node yields fixed `SignerError`, `leaks:false`. |
| SC-13 | **Now matches amended contract:** configured approval policy survives; execution context unavailable and provider evidence unverified. The frozen original schema still rejects that combination; the 2026-11-22 amendment explicitly allows the difference. |
| SC-14 / SC-15 | **Now matches:** inconsistent backup flags, malformed extension data, and 0/1/31/33-byte registration challenges refuse. |
| Wave2 1 | **Now matches** with reference-check adapter: missing/unused assets, fake PNG and wrong dimensions refuse; without adapter the result explicitly reports `unchecked-references`. |
| Wave2 2 | **Now matches:** mutation during encoding changes neither returned digest nor output bytes. |
| Wave2 3 | **Now matches:** invalid histories cause zero nonce/proof requests; v2 bare epoch zero is the explicit §24.12 exception. |
| Wave2 4 | **Now matches:** zero/nine-key, v2-body and epoch-33 transitions refuse. |
| Wave2 8 | **Now matches** original inputs: 33 literal brackets, 2,001 lazy quote lines and 1,500 unmatched markers pass pre-scan and production compilation. |

Excluded rather than closed: cce9 F5–F7 (deployment); SC-02/09/10/11/12 (CLI filesystem-specific findings, outside this core review); Wave2 5–7 (reader/link policy). General store conformance checks below do not close those specific CLI findings.

## Execution and reproducibility

Snapshot: `mkdir` via `mktemp -d`; `git archive b0864f2b | tar -x -C R`. Initial install encountered cache permissions/network proxy failures; copying the existing Bun cache to `/private/tmp/manifest-core-signing-bun-cache` and running `BUN_INSTALL_CACHE_DIR=/private/tmp/manifest-core-signing-bun-cache bun install --frozen-lockfile` succeeded. Bun `1.4.4 (f1e06c2fc)`; lock SHA-256 `04be3ce98fc4493fd7a64cc97ec48d922c5ceeb740a3ce11bdd2dbf60956d2cb`.

Commands from R (brace groups denote the exact listed test paths):

```sh
bun test packages/core/test/v2/covers.test.ts
bun test packages/core/test/v2/{signed-delete,delete-commit,trust-deletions}.test.ts packages/core/test/restore-deleted-row.test.ts
bun test packages/core/test/v2/{trust-bound-and-order,trust-bound-step,trust-fork,adopt,one-value}.test.ts
bun test packages/adapters-browser/test/{logs,studio}.test.ts packages/cli/test/store-conformance.test.ts
bun test packages/core/test/signer.test.ts packages/protocol/test/{protocol,proof-regressions,registration,transition,draft}.test.ts
bun test packages/core/test/compile.test.ts packages/content/test/budget.test.ts -t 'draft operations|edition.prepare uses|draft.write completes|compileWithin|codex-wave2 finding 8'
bun test packages/protocol/test/v2/{claim,head-key}.test.ts
bun test review-coverage.test.ts
bun review-fork-bounds.ts
bun review-adopt-bound.ts
bun .review-prior-concurrency.ts
bun .review-prior-approval.ts
bun packages/core/test/v2/review-atomic.ts
bun packages/core/test/v2/review-restore-atomic.ts
bun run check:spec
```

Test groups in order: **25/25, 26/26, 83/83, 188/188, 225/225, 16/16 (81 filtered), 68/68, 1/1**. The last test asserts that the CS-03 reproduction succeeds; it is evidence of the difference, not a conformance pass. All six executable probes exited 0 with the observations above. Specification checksum verification passed; all 2,198 original archived files remained byte-identical. No specification validator/reference regeneration was needed or performed.

Temporary probe SHA-256 (paths relative to R):

| Artifact | SHA-256 |
| --- | --- |
| `review-coverage.test.ts` | `e1202f66372d03aaaa9b5de2bf3f186b4ee48f779351d3c76bdf0a9e2d884bfb` |
| `review-fork-bounds.ts` | `1edc059569b56bb48631ae53bc4ce3b5ee7e82ca9f00ed29a57caae50811ea48` |
| `review-adopt-bound.ts` | `3fb3feb9c69f6f28a5ccf266135dc3c428ae56c86bff5fb1a92264a45f2febe5` |
| `.review-prior-concurrency.ts` | `11062fa745c4ffdc671fc6f7ef1713da128680e2c31acfb068d586a6e09d72d1` |
| `.review-prior-approval.ts` | `1fe91a246d9c398ce2994922077e36c90f99c9749336e07605c2b800568601a8` |
| `packages/core/test/v2/review-atomic.ts` | `8693d6cd49f4cf80e341fc36c872fca34bb88df71fa887c3b5d7d14d35c1567e` |
| `packages/core/test/v2/review-restore-atomic.ts` | `e3467e6cb8e73ca301f10d15c7902f2a0a55f649d4cd188fbe4275e20fd2be55` |

Not checked: browser rendering/accessibility or actual display-door visibility; real passkeys/PRF/provider sync; iOS Safari or other devices; process-kill/power-loss durability; CLI keychain/filesystem fault injection; deployment/bindings; comprehensive §32 qualification; exhaustive failure injection into every storage method. No UI changed, so layout runs were not performed. Existing tests and synthetic signatures do not stand in for those checks.

Next action: address CS-01's split import and CS-02's refusal handling, resolve SC-04's workspace coordination against its retained contract, and reconcile the brief's `covers` commit requirement with §29.3. Rerun the affected reproductions on the resulting candidate; this report approves no implementation or release gate.
