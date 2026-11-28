# Signer, custody, project-store and browser-bridge conformance review

**Result: changes required.** Two high, twelve medium, and one low findings remain on the reviewed candidate. The high findings permit an exported signer to release an unapproved authority signature and permit concurrent initialization to overwrite acknowledged author work. Passing stock tests do not close these findings.

Reviewed revision: **9b50d12b8047f288ead8007221014ea7d3b1e836**. Review completed 2026-11-21 America/Los_Angeles (2026-11-22 UTC). This is an independent review, not implementation approval, task integration, or release-gate acceptance.

## Scope and execution identity

The assigned brief was factory/reviews/codex-signer-conformance-brief.md. I used its requested git-archive snapshot at /private/tmp/manifest-signer-review.HvlIj4 and installed dependencies there. No archived source file differs from that commit after the checks. The working repository's product source and spec/ were not edited.

Reviewer: Codex, described by the supplied runtime as based on GPT-6, through this Codex API/tool session. The runtime did **not expose a verifiable exact model deployment identifier or inference endpoint**; neither is invented here. Supporting review runs were /root/proof_review, /root/approval_review, and /root/store_review, inheriting the same runtime. This missing endpoint detail remains an evidence limitation.

Contracts: spec/README.md, the relevant PRD chapters and component documents, policy.json, operations.json, API/local-data schemas, the storage port/browser adapter, and factory/amendments.md at the archived revision. Related task definitions/dependencies MP-T040, MP-T042, MP-T063 and MP-T064 were inspected; no factory task or gate was moved to done. The explicit archive-only review instruction governed isolation instead of an implementation worktree.

The CLI amendment permits the software credential and requires unverified/non-passkey labeling. It does not close MP-ACT-003 or MP-ACT-014. The time-prefixed user-handle amendment and removal of the library were applied. Founding necessarily uses an authority possession proof; that specified exception is not itself an illicit non-snapshot signature.

All generated keys were synthetic and held in memory. A stand-in security executable exercised the macOS process wrapper; no login-keychain item was created, deleted, or read. No port 8787 or 4321 was used. Browser checks used 9318/9319 and CDP 9320, then closed their servers/browser.

Evidence scripts and outputs are retained in the companion **codex-signer-conformance-evidence.tar.gz**, with SHA256SUMS inside. Extract it into a fresh copy of the reviewed revision to recover .review/. Inputs below are synthetic. Source locations refer to the reviewed revision.

## Findings

### SC-01 — High — caller mutation crosses the approval gate and snapshot-only restriction

**Location:** packages/core/src/signer/software.ts:182, :183, :185; exported through packages/core/src/signer/index.ts:2.

**Input/procedure:** Create an approval-required software credential. Approve the hash represented by 32 bytes 0x03 through the real ApprovalGate. Call the exported signer with purpose snapshot and that hash. Immediately after obtaining the promise, mutate the same input object to purpose authority and the hash represented by 32 bytes 0x05, while the vault read is pending.

**Observed:** The gate saw only the original snapshot. The returned proof has purpose authority and the replacement commitment; verifyProof for that unapproved authority returns {"ok":true}. This works without a dishonest gate or raw-key access. Later service verification could reject it, but the exported signer has already returned the signature.

**Contract:** MP-ACT-004/006/007; MP-ACT-005's immutable commitment/bounded adapter rule; MP-API-010.

**Required correction:** Copy and validate the complete signing input before checking approval, use that immutable value throughout all awaits, and bind approval to the actual preparation.

Reproduction: .review/approval/probe.ts, case mutate-after-gate; exact output in .review/approval/probe.stdout.

### SC-02 — High — concurrent init can erase an acknowledged draft

**Location:** packages/cli/src/store.ts:107 (check followed by unlocked initialization), :146 (unconditional temporary-file replacement).

**Input/procedure:** Two child processes both observe no project. Pause B after that observation. Let A initialize project 11111111-1111-4111-8111-111111111111 and successfully save a draft containing “This acknowledged draft is lost.” Resume B, initializing project 22222222-2222-4222-8222-222222222222.

**Observed:** Both initializations return kind:ok. A's save returns {"kind":"ok","value":{"revision":0,"projectRevision":1}}. Final project is B with remainingDrafts:0. Initialization never acquires the write lock.

**Contract:** MP-DAT-002 acknowledged-state preservation and atomic writes; MP-LOC-001 project ownership; API section 6 storage transaction contract.

**Required correction:** Make initialization an exclusive create under the same coordination boundary, with a final existence check that cannot overwrite a newly created project.

Reproduction: .review/store/process.test.ts, first case; .review/store/process.out.

### SC-03 — Medium — approval identifies a hash, not an exact preparation

**Location:** packages/cli/src/host.ts:35; packages/cli/src/cli.ts:240, :263.

**Input/procedure:** With a fixed host clock, prepare the same draft/selection once for url and once for file. Approve the URL preparation's snapshotHash, then publish the file preparation using that gate.

**Observed:** sameSnapshot:true, preparationsDiffer:true, approvedOutput:"url", publishedOutput:"file", ok:true. These are both normal service-generated preparations; no file tampering is needed.

**Contract:** MP-ACT-004; MP-API-009/010/024; MP-LOC-003 includes outputFormat in preparation identity.

**Required correction:** Bind approval to preparationId and its project/authority/output context, not only snapshotHash.

Reproduction: approval probe, same-snapshot-different-preparation.

### SC-04 — Medium — ceremony coordination is per service instance, not workspace

**Location:** packages/core/src/publish.ts:79, :90; packages/cli/src/host.ts:72; packages/cli/src/store.ts:153.

**Input/procedure:** Open two hosts over the same project directory and memory vault. Approve the same preparation in both, submit the same publication request ID concurrently, and hold vault reads at a barrier.

**Observed:** peakVaultRequests:2, signingReads:2, outcomes:["ok","ok"], sameReceipt:true. The receipt is idempotent, but two signing ceremonies overlap. The file lock applies only during storage transactions.

**Contract:** MP-API-013's single active workspace ceremony/coordination lease, carried into the shared service by MP-ACT-006.

**Required correction:** Coordinate preparation-to-commit across hosts/processes with recoverable ownership, then retain the final revision-guarded transaction.

Reproduction: approval probe, two-hosts-one-workspace. This executed two service instances in one process; a two-process signer race was not separately executed.

### SC-05 — Medium — the terminal approval omits frozen content and selected catalog

**Location:** packages/cli/src/cli.ts:245; packages/cli/src/terminal.ts:19.

**Input/procedure:** Publish approval-required Markdown “# Review Title” followed by “Exact prepared body for review.” Capture the ApprovalRequest sent to the terminal renderer.

**Observed:** Labels are exactly Operation, Publisher, Publication, Edition, Output, Signs for. containsPreparedBody:false, hasSelectionField:false, hasFullCommitment:true. The renderer prints those rows and the hash; it offers no frozen-content/catalog review. Continuing selections may include older editions that are absent from this view.

**Contract:** MP-ACT-004 and MP-API-010 require prepared content and selected editions/catalog before approval.

**Required correction:** Present the frozen records and exact selected catalog, with the existing identity/size/commitment details.

Reproduction: approval probe, approval-view, plus renderer source inspection; no interactive TTY test was performed.

### SC-06 — Medium — approval-required founding never calls the configured approver

**Location:** packages/cli/src/cli.ts:148 through the call at :153; packages/core/src/signer/software.ts:149.

**Input/procedure:** Run publisher create with policy approval-required and an approval callback that records invocations.

**Observed:** Publisher creation succeeds and the founding authority assertion is produced; founderPromptCount:0. The configured callback cannot deny or report unavailable interaction for this credential action. The publication path later invokes it.

**Contract:** MP-ACT-004's applicable credential-action approval and operations.json publisher.create interactionRequirement:signer-policy; the software-credential amendment does not expressly exempt founding.

**Required correction:** Route founding through the configured approval policy, or obtain an explicit contract decision that invoking this CLI command itself constitutes that approval. This finding concerns the missing policy step, not the required authority-purpose founding proof.

Reproduction: approval probe, approval-view.

### SC-07 — Medium — failed founding can leave an orphaned key, and deletion failure is ignored

**Location:** packages/core/src/signer/software.ts:132 (put outside cleanup try); packages/cli/src/cli.ts:153 (commit exception outside cleanup); packages/cli/src/vault.ts:49 (unchecked delete result).

**Inputs and observed results:**

| Fault | Observed result |
| --- | --- |
| Memory vault persists the entry, then throws to simulate failed readback | CLI exit 2, INTERNAL_ERROR, keyCount:1, removeCalls:0, publisher:null |
| After key storage, create a directory at the project's .PID.tmp path so founding commit throws EISDIR | CLI exit 2, INTERNAL_ERROR, keyCount:1, publisher:null |
| Stand-in security exits 1 for delete-generic-password | macosKeychain.remove resolves; rejected:false |

**Contract:** Brief item 3's failed-founding cleanup requirement; MP-ACT-007 custody/recovery; software.ts:111's promised cleanup. MP-ACT-002 permits a remaining provider credential only with an explicit retry/recovery path; none is supplied for these orphaned entries.

**Required correction:** Encompass partial put and thrown project commits in cleanup, verify/report removal outcomes, and preserve an explicit recovery reference when cleanup cannot complete.

Reproduction: .review/root/probe.ts, put_persists_then_throws, project_commit_throws, remove_exit_1. These are injected failures, not observed failures of the live login keychain.

### SC-08 — Medium — malformed vault JSON exposes key material in a thrown Node diagnostic

**Location:** packages/core/src/signer/software.ts:108.

**Input/procedure:** Generate a synthetic key in memory, then corrupt its stored JSON to {"d":<the generated private scalar>} without JSON quotes. Invoke softwareSigner under Node v22.23.4.

**Observed:** An uncaught SyntaxError from JSON.parse reaches the SDK caller. messageContainsPrivateScalarPrefix:true for the first eight characters of the actual generated private scalar. The saved probe output contains only this boolean, not the scalar.

**Contract:** MP-ACT-007 explicitly excludes private key material from diagnostics and SDK-visible results; the brief includes thrown values.

**Required correction:** Catch parsing/validation failures inside the custody boundary and return a fixed structured unavailable/corrupt-credential error. Validate the entry before use.

Reproduction: .review/root/node-vault.ts, bundled with bun build --target=node and executed with node; .review/root/node-vault.stdout. This demonstrates a thrown-value leak, not a successful CLI stdout leak. The Bun malformed-JSON control did not echo the scalar.

### SC-09 — Medium — file storage accepts invalid state and inputs the browser adapter rejects

**Location:** packages/cli/src/store.ts:138, :178, :200, :242, :259, :278, :315. Counterparts: packages/adapters-browser/src/storage/database.ts:15 and studio.ts:197, :327, :357, :368, :403, :455, :485.

The file reader validates only format/version and a string project.id before casting the rest. These are all **observed** browser/file discrepancies; the full field-validation space is larger.

| Read input changed by hand | File result | Browser result |
| --- | --- | --- |
| Project revision:-1 | ok | STORAGE_UNAVAILABLE/damaged |
| Publisher {bad:true} | ok | STORAGE_UNAVAILABLE/damaged |
| Publication {bad:true} at valid hash | ok | STORAGE_UNAVAILABLE/damaged |
| Draft {bad:true} at valid UUID | ok | STORAGE_UNAVAILABLE/damaged |
| Preparation {bad:true} at valid hash | ok | STORAGE_UNAVAILABLE/damaged |
| Receipt {bad:true} at valid UUID | ok | STORAGE_UNAVAILABLE/damaged |
| Snapshot {bad:true} at valid hash | ok | STORAGE_UNAVAILABLE/damaged |
| Record {bad:true} at valid hash | ok | STORAGE_UNAVAILABLE/damaged |
| Authority {bad:true} at valid hash | ok | STORAGE_UNAVAILABLE/damaged |

| Write input | File result | Browser result |
| --- | --- | --- |
| init label length 161 | ok | INVALID_ARGUMENT |
| saveDraft ID "invalid" | ok | INVALID_ARGUMENT |
| saveDraft title length 161 | ok | INVALID_ARGUMENT |
| saveDraft Markdown length 1,048,577 | ok | INVALID_ARGUMENT |
| saveDraft with four asset hashes | ok | INVALID_ARGUMENT |
| saveDraft additional secret:"unexpected" field | ok | INVALID_ARGUMENT |
| savePublication empty title | ok | INVALID_ARGUMENT |
| savePublication branding.palette:"custom" | ok | INVALID_ARGUMENT |
| savePreparation with only preparationId | ok | INVALID_ARGUMENT |
| commitPublication outputDigest:"bad" | ok | INVALID_ARGUMENT |
| commitPublication authorization.signature:"bad" | ok | INVALID_ARGUMENT |
| Founding certificate.body.publisherId names another publisher | ok | INVALID_ARGUMENT |
| Founding epoch-zero certificate.body.previous is nonnull | ok | INVALID_ARGUMENT |
| Founding userHandle:"bad" | ok | INVALID_ARGUMENT |

**Contract:** MP-LOC-001/002/003, local-data.schema.json, PROTOCOL section 4.1's epoch-zero authority, API section 6, and the brief's explicit browser-adapter equivalence requirement.

**Required correction:** Apply the same runtime shape and relational checks at every file-store read/write boundary. Shape validation here does not substitute for cryptographic verification; neither adapter is claimed to verify signatures merely by storing them.

Reproduction: .review/store/differential.test.ts; .review/store/differential.out. Browser code ran against fake-indexeddb 6.2.6.

### SC-10 — Medium — a publication head can advance without its expected binding

**Location:** packages/cli/src/store.ts:309; browser counterpart studio.ts:424, :441.

**Input/procedure:** Submit a storage commit with the correct project revision and a head update for an existing publication, but expected.publications:[].

**Observed:** File adapter returns ok and stores the head/receipt/snapshot. Browser adapter returns STALE_PREPARATION targeting the publication.

**Contract:** MP-API-011 and MP-LOC-003 require relevant settings/head observations in final compare-and-commit.

**Required correction:** Restrict head updates to the publications covered by the expected binding set.

Reproduction: store differential probe. The ordinary core caller currently supplies the expected list; this is a storage-port boundary failure.

### SC-11 — Medium — interruption leaves a lock that never expires or recovers

**Location:** packages/cli/src/store.ts:157, :170; temporary-file rename at :149.

**Input/procedure:** Exit a child with status 73 immediately before rename, after writing the new temporary project.

**Observed:** Old project bytes remain identical; temporary project has revision 1; manifest-project.lock remains. Two fresh processes each return STORAGE_UNAVAILABLE with reason locked. The file has no owner/lease data, and the implementation provides no abandoned-lock recovery.

**Contract:** MP-DAT-002 interruption recovery and API section 6 transaction behavior; the brief explicitly requires crash-between-temp-and-rename analysis.

**Required correction:** Provide recoverable lock ownership and an actionable abandoned-work path. Preserve the existing old/new-file atomicity.

Reproduction: .review/store/process.test.ts, crash case. Physical power loss was not tested; source lacks fsync, so power-loss durability is unestablished.

### SC-12 — Medium — expected write errors escape the storage Outcome contract

**Location:** packages/cli/src/store.ts:148, :161; packages/core/src/ports/store.ts:125. Browser classification is in storage/database.ts.

**Input/procedure:** Make a directory named manifest-project.json.<current pid>.tmp, then call saveDraft.

**Observed:** Promise rejects with Error/code:EISDIR/syscall:open instead of resolving a storage-error Outcome. Original project bytes remain unchanged and the normal finally removes the lock. The same missing catch surrounds other write/rename failures.

**Contract:** Storage port Outcome; MP-API-003 structured expected failures; MP-DAT-006 recovery.

**Required correction:** Classify expected filesystem failures at the adapter boundary while retaining original data and distinguishing cleanup failure.

Reproduction: store differential probe. EISDIR was executed; disk-full/rename-permission failures were not separately injected.

### SC-13 — Medium — standard system.describe loses the configured approval policy

**Location:** packages/core/src/signer/capabilities.ts:75, :81; packages/cli/src/host.ts:70; CLI wrapper at packages/cli/src/cli.ts:310.

**Input/procedure:** Create one unattended and one approval-required publisher. Call both describe --json and call system.describe --params '{}' --json.

**Observed:** Both standard signer records say approvalMode:"unavailable" and executionContext:"unavailable". Both validate against SignerCapabilities. Only the separate CLI wrapper's signer.policy distinguishes the configured policies; it also supplies the non-passkey note. Both records correctly retain adapterId:"manifest-cli-software-credential", evidenceStatus:"unverified", unattendedSupport:"unverified".

**Contract:** MP-ACT-005 and MP-API-006 require system.describe to expose the actual configured policy.

**Required correction:** Reconcile the amended CLI host with the schema's browser-only execution-context condition, then expose the actual policy in the common capability record. Do not solve this by claiming verified unattended support. This is a contract/schema gap as well as an output defect: the current conditional schema forces unavailable for this execution context.

Reproduction: .review/root/probe.ts, capability_unattended and capability_approval-required.

### SC-14 — Medium — registration accepts inconsistent backup flags and malformed extensions

**Location:** packages/protocol/src/webauthn.ts:265, :271.

**Input/procedure:** Independently construct otherwise valid registrations in production, staging, and local:9317 with (a) flags 0x55: UP|UV|AT|BS without BE; (b) flags 0xc5 with ED set but no extension bytes; or (c) 0xc5 followed by 0xff.

**Observed:** verifyRegistration returns ok:true with the public key in every profile. The producer normally emits 0x45 without extensions and does not trigger this gap.

**Contract:** MP-PRO-030's valid registration requirement and its WebAuthn dependency: [WebAuthn registration §7.1](https://www.w3.org/TR/webauthn-3/#sctn-registering-a-new-credential) requires BS unset when BE is unset; [authenticator data §6.1](https://www.w3.org/TR/webauthn-3/#sctn-authenticator-data) requires the ED flag to agree with a following extension CBOR map. MP-PRO-041's explicit flag list is assertion-specific and is not being misapplied here.

**Required correction:** Validate registration flag relationships and consume/validate extension data according to the adopted registration profile. No forged publisher or bypass of founding possession was demonstrated.

Reproduction: .review/proof/probe.ts and output.ndjson.

### SC-15 — Low — registration accepts a challenge of the wrong length

**Location:** packages/protocol/src/webauthn.ts:255 and client-data comparison at :95.

**Input/procedure:** Supply a registration challenge of 0, 1, 31, or 33 bytes and clientData.challenge encoding exactly those bytes, in each of the three profiles.

**Observed:** verifyRegistration returns ok:true for all lengths.

**Contract:** MP-PRO-030 requires a fresh 32-byte registration challenge.

**Required correction:** Enforce 32 bytes at the verifier boundary. Randomness/freshness itself cannot be proven by this parser. The normal CLI asks crypto.getRandomValues for 32 bytes, so no generated short challenge was observed.

Reproduction: proof probe, registration challenge-length cases.

## Checks found correct

Each line below is a distinct passing check, limited to the stated evidence.

- **Proof:** Generated founding authority and snapshot proofs verify under production, staging, and local:9317; all six cross-profile combinations reject.
- **Registration bytes:** 164 bytes: 37-byte header, zero 16-byte AAGUID, two-byte credential-ID length, 32-byte ID, canonical 77-byte ES256 COSE key; flags 0x45 and counter zero.
- **Public key/identity:** P-256 x/y are 32 bytes each and match the key and credential ID used in the founding descriptor; founding possession is verified before successful return.
- **User handle:** 32 bytes, with the first eight encoding the publisher creation time in big-endian Unix milliseconds and the remaining 24 random, as amended.
- **Assertion bytes:** Exact 37-byte authenticator data, RP hash, flags 0x05, zero counter, correct original clientData bytes/type/origin/crossOrigin/challenge, 32-byte nonce, unpadded Base64url, and DER ES256 signature.
- **Assertion verification:** Purpose/hash/key/nonce/credential/RP/origin/signature negatives reject; required flags and BS⇒BE are enforced; both valid high-s and low-s signatures pass.
- **Verification order:** Bounded representation/shape checks precede expected bindings, client data, RP/flags, credential and signature checks; no order-dependent acceptance bypass was found.
- **Approval/service:** Same-service concurrent request, committed replay, and new-request replay of a committed preparation return the saved result with one signing read total.
- **Request conflict:** Another preparation under an already committed request ID returns REQUEST_CONFLICT/request-reused with no new signature.
- **Staleness:** A draft edit after preparation returns STALE_PREPARATION/draft-changed before any signing vault read.
- **CLI refusal:** Generic call refuses signing operations; denied/no-terminal publication paths preserve the preparation and return PASSKEY_CANCELLED/INTERACTION_REQUIRED.
- **Gate consumption:** One unchanged input cannot consume one real ApprovalGate approval twice in parallel.
- **Custody success:** Stock CLI journey tests found no private scalar in project files or captured CLI stdout/stderr/JSON.
- **Vault transport:** Stand-in tests show secret input goes to the child's stdin rather than argv; the wrapper does not add secret environment values or expose child output through normal return values. Private child stdout used internally for key retrieval is not user-facing CLI stdout.
- **Vault write:** An exit-zero write that stores nothing is detected by readback; invalid account syntax is rejected before invoking security.
- **Credential loss:** Missing keys produce PASSKEY_UNAVAILABLE and preserve the existing publisher; replacement founding is refused.
- **Cleanup control:** Failure after a successful put, with a working remove (invalid clock case), leaves zero memory-vault entries.
- **Store revisions:** Draft/project revision conflicts reject without changing acknowledged state; forged record hash returns INVALID_PROOF.
- **Store normal writes:** Existing-project writes exclude a second process; the holder succeeds, contender reports locked, and the normal completion removes the lock.
- **Store crash atomicity:** Pre-rename interruption preserves the complete old project; normal write exceptions also preserve it.
- **Capability schema:** Actual software/no-signer/browser records and tested conditionals conform; no record claims production-validated evidence or supported unattended execution.
- **Studio bridge:** Actual installed bridge modules in Chromium refuse off-surface and unavailable operations; publisher.create and edition.publish return INTERACTION_REQUIRED with zero signing dispatches.
- **Bridge copy:** Nested request data remains the initial copied value after the caller mutates its original; cyclic input fails and functions do not cross into dispatch.
- **Origin boundary:** Cross-origin direct access raises SecurityError; a cross-origin postMessage produces no dispatch; bridge source opens no message command listener or remote endpoint.
- **Reader bridge:** Offers only system.describe with NO_SIGNER and refuses authoring/signing operations; installed bridge object is frozen and nonwritable/nonconfigurable.

The brief's universal “no exported function” guarantee also cannot be certified at the current trusted-host API boundary: softwareSigner accepts a caller-supplied gate returning true and signs a random snapshot digest without a project/preparation. The probe obtained a verifying proof with preparationsCreated:0 under stored policy approval-required. This is an explicit API trust-boundary limitation, not evidence that an untrusted web page can acquire the vault; SC-01 demonstrates the stronger bypass using the real gate.

## Commands, outcomes, evidence and omissions

From the isolated snapshot unless otherwise stated:

| Procedure | Outcome |
| --- | --- |
| git archive 9b50d12 piped to tar in a new empty directory | Exact reviewed tree extracted |
| bun install | Initial default-cache EPERM; explicit local-cache attempt then hit sandbox registry restriction |
| bun install --cache-dir /private/tmp/manifest-signer-review.HvlIj4/.bun-cache with authorized tool escalation | 159 packages installed |
| bun run test | **2,528 passed, 5 skipped, 0 failed** across the root/package runs |
| bun run check | Spec checksum and all package checks passed; web check blocked by sandbox log-write/loopback permissions |
| WRANGLER_LOG_PATH=<snapshot>/.review/root/wrangler.log bun run check with tool escalation | **Exit 0**, all checks passed; Astro reported 0 errors/warnings and Svelte 0 errors/warnings |
| bun .review/proof/probe.ts | 123 results covering three profiles |
| Focused signer/proof-regression/protocol suites | 85 passed, 0 failed |
| bun .review/approval/probe.ts | Seven behavioral cases, including the reported failures |
| bun .review/root/probe.ts | Custody fault, capability-schema and bridge-copy outputs retained |
| bun build .review/root/node-vault.ts --target=node --outfile=.review/root/node-vault.mjs; node .review/root/node-vault.mjs | Private-scalar-prefix diagnostic reproduced |
| bun test ./.review/store/differential.test.ts | 6 passed, 54 expectations confirming observed behavior/divergences |
| bun test ./.review/store/process.test.ts | 3 passed, 10 expectations; real subprocess initialization/lock/crash tests |
| CHROME_PATH=<cached headless shell> bun .review/bridge/runtime.ts | Chromium 153.0.8010.12 boundary harness passed, browserProblems:[] |
| bun test tests/unit/bridge.test.ts | 6 passed, 0 failed |
| Archive-byte comparison after verification | No changed archived files |

The custom tests intentionally assert several defective outcomes. Their green status confirms reproducibility, not conformance. Detailed commands, inputs and raw outputs are in the evidence bundle. Runtime: macOS 27.0.1 arm64, Bun 1.4.4, Node v22.23.4.

The browser run bundled the actual Studio/reader bridge installers with a recording author service. It is not a full Astro publishing journey, deployed-origin/header/CSP test, or credential ceremony. One early harness attempt had an error in its synthetic attacker script; only the harness was corrected before the recorded passing run.

Not checked: real login-keychain behavior/durability/permissions, production passkey providers, real unattended/approval ceremonies, human terminal interaction, iOS Safari or physical devices, physical power loss/fsync durability, full disk/network filesystems, every OS failure combination, production deployments, or the Python reference rerun. No contracts were edited, so the specification validator was not rerun; checksum verification and application conformance tests were performed. The five stock skips remain skips. Exact model/endpoint identification is unavailable as stated above.

**Next action:** The coordinator should assign fixes for SC-01 and SC-02 first, then resolve or explicitly disposition the medium/low findings and the capability schema conflict. Rerun these reproductions and the relevant integrated checks against the new candidate; this revision's evidence cannot approve a later commit.

Source archive SHA-256: a44543c7501ff07a4bdb9e240b94e2732dd56848c826c6d998f5c6966e8c8f2b  
spec/SHA256SUMS SHA-256: a917b82711c6c8488852e59d8694cd5323900a2a2b914e06c47460da1cdbedce  
factory/amendments.md SHA-256: c9bdf8ac1cbee496c9193e44f818a4c07ff9c7fde33687537491bd2df6be54f3

