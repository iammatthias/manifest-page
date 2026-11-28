# CLI and print conformance review

Reviewer/model: Codex, runtime-described as based on GPT-6; the exact model deployment/endpoint identifier is not exposed and is not invented here.
Thread: `01a21996-e7c3-7110-911f-89f9801f860e` (`/root`); supporting independent runs: `/root/store_review`, `/root/approval_review`, `/root/print_review`, inheriting that runtime.
Revision: **`b0864f2bba959c85954e873c016aaa0057c3b7a4`**. Date: 2026-11-26. Local build identifier: `81a68bb14ccf2b7e`.

**Result: changes required. Seven medium findings below.** CLI/Studio interoperability passed in both directions. Original store findings SC-02, SC-09, SC-10 and SC-11 now match in the executed cases; SC-12 remains in a narrower cleanup path. This review does not accept an implementation task or release gate.

## Scope and isolation

Followed `factory/reviews/codex-cli-print-brief.md`: `git archive b0864f2b | tar -x -C /private/tmp/manifest-cli-print.E65MZz`, then frozen-lockfile installation there. Only this report was written in the shared checkout. Temporary probes, build products and observations remain under the snapshot's `.review/`; they are not committed evidence artifacts. All 2,198 archived files were compared with their Git blob hashes after testing: zero changes. `spec/` checksum verification passed.

Read the specification README, relevant PRD/API/DATA/HUMAN-AGENTS/PRINT clauses, policy and operation catalogs, amendments, DESIGN §§24/27 and applicable later corrections, and review/print task definitions and dependencies (including MP-T040/042/063/064). Section 27 replaces section 24's delegated publication keys. Amendments preserve A3 in core while making the public print screen A4-only. No specification precedence conflict was silently resolved by changing the archive.

Software credentials used an in-memory test vault; no keychain item was created. Studio used Chromium's virtual authenticator and the repository's explicitly synthetic large-blob adapter. This is not production unattended-passkey evidence. No staging request was made. Local ports were 8916/8917 and CDP 9616; none of the prohibited ports was used. Browser teardown killed its launched process; server PIDs 79368/79377/79386/79393/79396 were terminated and verified absent.

## Earlier store findings

| Finding | Status on this revision | Executed evidence |
| --- | --- | --- |
| SC-02 | **Now matches** | Two processes paused after observing no project: A initializes and saves; B resumes and returns `STALE_REVISION/occupied`; A's draft remains. Eight concurrent initializations have one winner. `store.ts:335` uses coordinated exclusive creation. |
| SC-09 | **Now matches for the original cases** | Shared file/fake-IndexedDB cases run for protocol versions 1 and 2: nine damaged collections are rejected; original invalid writes, digests, signatures and founding relationships are rejected. Full file parsing occurs at `store.ts:392`. |
| SC-10 | **Now matches** | A head update with `expected.publications:[]` returns `STALE_PREPARATION`; no head or receipt is stored, on both adapters and protocol versions. Guard: `store.ts:978`. |
| SC-11 | **Now matches for process interruption** | Child exits 73 before rename; old bytes survive; a fresh process recovers the abandoned lock/temp file and writes. Eight simultaneous recoverers preserve eight drafts. PID-reuse recovery passes when process inspection is permitted. Physical power loss remains untested. |
| SC-12 | **Still differs, narrowed** | Original deterministic-temp-name collision no longer applies; injected write `EISDIR` returns `STORAGE_UNAVAILABLE/write-failed`, unchanged bytes and no lock. Lock-release `EACCES` still rejects after committing: CP-01. |

## Findings

### CP-01 — Medium — lock cleanup throws after the write committed (SC-12 residual)

**Location:** `packages/cli/src/store.ts:438`, `packages/cli/src/lock.ts:128`.
**Input:** Save a valid draft; inject `EACCES` only for `rmSync(manifest-project.lock)`, after the ordinary write/rename succeeds.
**Observed:** `rejected:true, code:EACCES, draftStored:true, revision:1, lockRemains:true`. The caller receives neither the storage Outcome nor an explicit committed-but-cleanup-failed result. This is an injected filesystem fault, not a failure observed on the physical disk.
**Clause:** Storage port `Promise<Outcome<...>>`; MP-API-003 structured expected filesystem failures; MP-DAT-006 recovery. Handle cleanup failure without losing the acknowledged transaction outcome. Reproduction: `.review/store/faults.ts release-eacces`; control: `write-eisdir`.

### CP-02 — Medium — stale or superseded approval can still release a valid signature

**Location:** `packages/cli/src/review.ts:107`–112; `packages/core/src/signer/software.ts:274`, `:313`.
**Input:** Prepare an issue, write draft revision 0→1, then call the exported CLI host's `sign` with the original ceremony/preparation and approve its real review. Separately, prepare twice and sign the replaced first ceremony.
**Observed:** First preparation reads `state:"stale"`, yet the old frozen content is offered for approval and a proof is returned that independently passes `verifyHeadProof`. Commit rejects `STALE_PREPARATION/draft-changed`. The superseded case also returns a signature, then rejects `STALE_PREPARATION/ceremony-not-found`. Both leave zero receipts.
**Clause:** MP-ACT-004 invalidates the approval opportunity when content changes; MP-ACT-006/MP-API-009 require stale-preparation protection. Recheck validity before releasing the assertion, including after approval. This demonstrates the exported local host boundary; an ordinary concurrent terminal-command bypass was not demonstrated. Reproduction: `.review/approval/probe.ts`.

### CP-03 — Medium — CLI approval omits the signed expiry value shown by Studio

**Location:** `packages/cli/src/review.ts:79`, `:153`; counterpart `apps/web/src/studio/Covers.svelte:26`–27; formatter `packages/core/src/v2/covers.ts:118`.
**Input:** Publish an issue, run `publication update --expires 1w`, prepare a publication signature, and render the CLI approval for that ceremony.
**Observed:** `ceremony.covers.expiry=604800`; CLI prints `Signs  Expiry`, with no duration anywhere in its prompt. The same ceremony using Studio's formatter arguments produces `Expires after 1 week`. The CLI omits `expiryLabel`; its publish/delete “Also signs” path has the same omission.
**Clause:** Brief item 2; MP-ACT-004/MP-API-010 exact review; DESIGN 29.3 item 9 / MP2-217 shared `covers` wording. Supply the actual signed setting through the shared wording contract. Reproduction: `.review/approval/probe.ts`.

### CP-04 — Medium — editing a preview response changes the accepted print plan

**Location:** `packages/print/src/preview.ts:37`, `:45`; `packages/print-browser/src/service.ts:188`, `:314`, `:330`.
**Input:** Prepare an A4 reading job; request its preview; remove body glyph runs from the returned `pages[0].commands`; open the same job.
**Observed:** Eight runs removed; output accepts the job with `dialogRequested:true, outcome:"unknown"`; the recording print surface receives zero body runs and `0/85` source units. The reported layout digest is unchanged, but recomputing it detects changed content. Preview returns aliases of the stored plan.
**Clause:** MP-PRT-007 complete coverage, MP-PRT-016 immutable shared plan, MP-PRT-017 frozen placements, MP-PRT-020 digest binding. Isolate returned values from the accepted plan. This is an exported local SDK boundary defect; the normal page consumer reads without mutation, and no hostile-document exploit was demonstrated. Reproduction: `.review/print/probe.ts`.

### CP-05 — Medium — an open print session can prepare and print after entry expiry

**Location:** `apps/web/src/print/mount.ts:61`; `packages/print-browser/src/service.ts:156`, `:314`.
**Input:** Fully verify the signed `factory/protocol-v2/vectors/expiry.json` artifact at `expiresAt−1s`, register its source and prepare; move the controlled clock to `expiresAt+301s`; open that job and prepare another.
**Observed:** The reader now returns `expired`, while the existing job still opens and the new preparation is `ready`; the recording print callback receives all 31 source units. The page's boot verification is not repeated at either operation.
**Clause:** DESIGN §24.8 MP2-156 explicitly permits no print job for an expired entry; §27.10 retains that rule. Enforce it when preparing/opening a job. This executed the real verifier/service with controlled time, not a native print dialog. Reproduction: `.review/print/expiry.ts`.

### CP-06 — Medium — signing failures expose the complete credential identifier

**Location:** `packages/cli/src/cli.ts:141` (also `:126`); normal outputs at `:300`, `packages/cli/src/host.ts:39`, and approval rows in `packages/cli/src/review.ts:128`, `:152`.
**Input:** Create and publish using the memory vault; clear that vault; run `publish --draft <id> --json` again.
**Observed:** Exit 2, `PASSKEY_UNAVAILABLE`; stderr's message contains the exact generated credential ID (`missingErrorCredential:true`). Normal `publisher create --json`, `describe --json` and the terminal approval also contain it. No private-key exposure is claimed.
**Clause:** Brief item 5's explicit credential-ID exclusion; MP-OPS-006 excludes credential details from diagnostics. Remove the ID from failure text or provide a non-sensitive reference. Public credential metadata in intentional SDK results is permitted by MP-ACT-007, so that broader output policy needs explicit reconciliation, not silent redaction of required protocol data. Reproduction: `.review/root/cli.ts`.

### CP-07 — Medium — a refused generic call loses the schema's response envelope

**Location:** `packages/cli/src/cli.ts:558`–559, `:700`; `factory/protocol-v2/api.schema.json#/$defs/edition_publish_Response`.
**Input:** In an initialized project, `manifest call edition.publish --params '{}' --json`.
**Observed:** Exit 4; stderr contains only `{"error":{..."code":"INTERACTION_REQUIRED"...}}`. AJV rejects it because the failure envelope requires `apiVersion`, `operation`, `requestId` and `ok`. In contrast, `call publication.list` with invalid `projectId` returns a conforming failure envelope on stdout. Refusing generic signing is correct; the machine-readable shape is inconsistent.
**Clause:** Brief item 5; MP-API-002/003/029 exact envelopes and structured errors; `call` advertises a response envelope. Preserve that envelope for surface-level refusals. Reproduction: `.review/root/refused-call.ts`.

## Checks found correct and output boundaries

- CLI→reader: actual CLI publish under `local:8916`; built reader says verified, “CLI review issue,” “CLI review zine,” No. 1; full publisher ID in Details matches CLI inspection (`qZh9u243ug3xYBpaZz-vIvWGyinaxu8GuJ3vR-G4Xlc`).
- Studio→CLI: UI-created virtual passkey, typed draft and clicked publish; CLI `verify --profile local:8916` exits 0, structure/content policy pass, “Studio review issue,” “Studio review zine,” No. 1; publisher matches Studio and reader (`lUyQ8ZM8GkH6iLPW1MGOcj3HfTRn83siNWI9XN9QPvM`).
- Browser observation: no recorded console errors, uncaught exceptions or CSP violations; inspected screenshots of both reader Details views and Studio's published dialog.
- Refusal: at the approval gate, denied publish, publication sign, edition delete and publication delete preserve exact prepared project bytes and produce no new receipts; founding denial/no terminal creates neither key nor publisher. Creating/retaining the preparation before that gate is intentional.
- Timeout control: an approver throwing a synthetic timeout returns `interaction-required`, unchanged project bytes and zero receipts.
- Normal review: publisher, operation, publication, issue number, frozen content, transport estimate, output, origin, full preparation ID and commitment appear; wrong key/mismatched stored commitment is refused.
- Review integrity: executed regressions cover control/bidi escaping, distinct URL/file approvals, changed title/description and close commitment.
- Frozen print source: the actual CLI artifact passes the reader pipeline and all six A4/A3 × mini8/booklet/reading compositions; document hash, title and sequence match; every source UTF-16 unit is retained (`74/74`).
- Print coverage: mixed real-font fixture retains `85/85` source units in all six combinations; selected tests cover images, explicit overflow, ordering, all styles, type floors, imposition and cancellation.
- Print presentation: preview and output use the same placement renderer and exact physical dimensions; folded reading-output rejection and `outcome:"unknown"` behavior pass. Neither a callback nor this review establishes paper output.
- Source gate: print-page boot refuses unverified, expired and content-rejected input; composition binds edition/document/publication hashes and frozen HTML without recompiling Markdown.
- JSON success: sampled `call publication.list`, `publisher.read`, `link.inspect`, `edition.prepare` and `preparation.read` responses pass the v2 overlay schema; publication create/list convenience data also pass their Data definitions.

The blanket “no output includes a full link or source text” cannot be confirmed literally: `publish` deliberately prints the full link, `draft create --json` returns Markdown, and approval deliberately shows frozen content. Those are requested local artifacts/reviews under MP-ACT-004/006 and the API, not demonstrated remote diagnostics leaks. The probe confirmed all three. The brief needs to distinguish intentional data results from logs/errors; CP-06 identifies the separate error-text issue.

Convenience JSON is also not identical to operation Data schemas: `publish --json` adds `expiresAt`, and `inspect`/`verify --json` add `olderFormat`; strict validation rejects those extra properties. No standalone schema is supplied for these CLI wrappers. This is a documented conformance boundary to resolve, distinct from CP-07's explicitly envelope-shaped `call` interface. Not every command/branch was schema-tested.

## Execution evidence and omissions

| Procedure in snapshot | Outcome |
| --- | --- |
| `bun install --frozen-lockfile --cache-dir <snapshot>/.bun-cache` | 138 packages installed; needed registry access after sandbox cache/network rejection. |
| `ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=<temporary path> bun run build` | Passed; an earlier attempt hit blocked Astro telemetry. |
| `bun run check:spec` | Passed; no specification/traceability edits, so no regeneration or specification-validator run. |
| `bun test packages/cli/test/store-conformance.test.ts packages/cli/test/store-process.test.ts` | 152 pass, one PID-reuse timeout under sandbox-denied `ps`; isolated escalated PID-reuse rerun: 1 pass. |
| CLI tests matching `approval policy|approval binds one ceremony`, then `deleting|changed settings are signed|declined publication sign` | 16 pass, 0 fail, 164 expectations. |
| Print compose/coverage/geometry and print-browser service suites; print-browser render suite | 325 + 10 pass, 0 fail. |
| `bun .review/store/faults.ts write-eisdir` / `release-eacces`; `bun .review/approval/probe.ts` | Controls and reported failures reproduced. |
| `bun .review/print/probe.ts`, `expiry.ts`, `verified-cli.ts` | Mutation/expiry failures and six verified-source compositions reproduced. |
| `bun .review/root/cli.ts`; `bun .review/root/refused-call.ts` | JSON validation, intentional-output checks and credential-error reproduction above. |
| Local Wrangler built Worker on 8916/8917; `BASE_PORT=8916 CHROME_PATH=<cached headless shell> bun .review/root/interop.ts` | Both full journeys passed; Chromium 153.0.8010.12; local-network execution required escalation. |

Synthetic fault probes intentionally establish defective outcomes; their successful execution is not a conformance pass. Runtime: Bun 1.4.4, Node v22.23.4. Harness-only mistakes (a verifier accessor and schema helper's absent v2 Error definition) were corrected before recording results; product source was unchanged.

“Expired approval” has no specified CLI clock deadline: MP-API-009 explicitly gives preparations no mandatory expiration, and terminal approval has no expired-answer/timer contract. Therefore an arbitrary elapsed interval cannot establish this check. The synthetic timeout/refusal controls passed; actual provider timeout and a real interactive terminal timeout were not executed. CP-02 covers concrete stale/superseded invalidation.

Not checked: real keychain/provider/unattended ceremonies, physical printing/folding, actual native print dialogs, optional printer-PDF/plotter gates, Safari/iOS or other physical devices, physical power loss, exhaustive filesystem failures, every font/glyph, every CLI output branch, staging/production deployment, or broad application/Python-reference suites. Four-width layout checks were not run because no UI was changed; this is not accessibility/device acceptance.

SHA-256 evidence anchors (files under the temporary snapshot; no companion bundle added):

| Artifact | SHA-256 |
| --- | --- |
| `spec/SHA256SUMS` | `a917b82711c6c8488852e59d8694cd5323900a2a2b914e06c47460da1cdbedce` |
| `factory/amendments.md` | `76a10fd8ce3393dcc0c8c3e9a5ec3a9918ca8116949c73923b4e608229e6539e` |
| `factory/protocol-v2/DESIGN.md` | `671ecdf834cd23e15c53b4f37a4d8c0179be8809eafbc593b1f12e070334c744` |
| `.review/store/faults.ts` | `af7fc5247ec57d371b05db3fdf17000d1c2fa1480f7dc0ccb362c1a198561cfa` |
| `.review/approval/probe.out` | `854ffe4a7ab713441c856214359a5885fa635bc61f5ab2b9c878f0b3bf08c553` |
| `.review/print/probe.out` | `bb6bf57aea1e68343470114f0e38acf48ed083e1a03a7287ff9c2fa5b43dcad4` |
| `.review/print/expiry.out` | `925e2ec0f2fb32b3c44b67711ce34a633386c533b0a1f99f1d64b49d9133c92b` |
| `.review/print/verified-cli.out` | `b510be52a5fbb2875843603a10f31e4e63b108adf2147f3b02cdc710f482b40b` |
| `.review/root/cli-summary.json` | `f499371f272c1f0b5773e0144cc7b986e00dc7bf801fd4bb9d551cbb3608fa82` |
| `.review/root/refused-call.json` | `702825f6a081d0b59dc507bcd8c4057700de083fd9dd666612274195b72217c8` |
| `.review/root/interop.json` | `7af9eb392295d85cdd27f2da201ae2151ceeb64ee5787ae0874485c9103f93a5` |
| `.review/root/cli.url` / `studio.url` | `d3d8f14b85161714ccbeebf6d989bad373b306ef56b5a9f274c2544b86ab200d` / `b8c26370334510ade936aadaace6d3fd2ee64886a09a5d226683dca35dbcde3f` |

**Next action:** Assign CP-01–07 fixes or explicit contract dispositions, define the intentional-output/CLI-schema boundaries, and rerun these focused reproductions on the resulting candidate. Keep physical/provider/device gates open; this revision's evidence cannot accept another revision.
