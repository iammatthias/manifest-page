# Protocol conformance review

Goal: check `packages/protocol` against the immutable specification, accepted amendments, Python reference, and earlier F1–F7 findings without editing source.

Verdict: changes requested. Ordinary generated bundles interoperate. Cache context, cumulative budgets, processing limits, writer bounds, and the production origin still have defects. No foreign-key signature forgery was demonstrated. This report does not approve release.

Reviewed 2026-11-21, starting at `031b9a2f629a26f7614eeaaefcaeb929bcd7ce32` on `main`; final candidate `111bd7e2cde4d0c85191c588a9311da7937f3a45`. The intervening change affects only `factory/trail.md`. Source paths and line numbers below refer to this unchanged candidate. Only this report was added by this review. Other agents' worktrees and ports 8787/4321 were not used.

Reviewer: primary Codex session, exact primary endpoint unavailable; delegated runs `/root/earlier_fixes`, `/root/coverage_cache`, and `/root/prose_divergences` used `gpt-6.2-sol` at `xhigh`. The third worker ended without a verdict; the primary inspected and reran its saved probes and supplied the judgments below. Evidence uses synthetic software keys or explicitly identified Chromium virtual credentials, never production unattended passkeys.

Evidence directories: `R=/private/tmp/manifest-conformance-root`, `C=/private/tmp/manifest-conformance-coverage`, `F=/private/tmp/manifest-conformance-fixes`, `D=/private/tmp/manifest-conformance-divergences`. These local artifacts contain scripts, inputs, and complete outputs. `PY` below is the brief's `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/venv2/bin/python`. Requirements reviewed include MP-T006–012 and their protocol dependencies, MP-PRO-010–014/020/030–041/050/070/080–084, policy.json, operation contracts, and amendments.

## Problems

**C1 · Medium · Cached editions bypass contextual content policy.** `packages/protocol/src/inspect.ts:322`, `:342`, `:363`, `:399`. In `bun $C/cache-limits.ts`, an edition lists an unused image while its document contains only a paragraph. Fully transported, it returns `content-rejected/CONTENT_POLICY_VIOLATION`. Omit only the edition and supply it through cache: `verified`, `contentPolicyValidated:true`, `available:1`; the real HTML validator plus asset-set policy was called with zero referencing editions. Two cached editions sharing that document return `available:2` when only the first edition's asset set matches. Present records bypass policy revalidation after the edition context changes. Violates MP-PRO-070 steps 8–9 and §3.5's prohibition on extra hidden assets. Recheck every rendering context after dependencies resolve.

**C2 · Medium · Cached rasters bypass the cumulative pixel bound.** `packages/protocol/src/inspect.ts:199`, `:358`, `:377`. `cache-limits.ts` supplies 13 distinct valid 1024×1024 PNGs across five editions, totaling 13,631,488 decoded pixels. Transported assets return `SIZE_LIMIT` before raster validation. The same assets supplied through cache return `verified`, policy true, five available editions, and 13 successful fixture PNG validations. Violates §7's 12-million-pixel cumulative bound and MP-PRO-070(9). Count deduplicated included and cached assets together before decoding.

**C3 · Medium · The processing ceiling and cancellation do not cover the pipeline.** `packages/protocol/src/inspect.ts:106`, `:113`, `:124`, `:358`. `bun $C/gates.ts` aborts during the first cache lookup and receives `verified/available:1`. `bun $C/gates.ts --wall-clock` delays that lookup 10,200 ms and still receives `verified`; a delayed rejecting step-8 policy returns nonretryable `CONTENT_POLICY_VIOLATION` after the ceiling. A pre-aborted 1 MiB gzip is fully inflated before `PROCESSING_LIMIT`. An approving step-8 callback eventually returns retryable `PROCESSING_LIMIT`, but nothing interrupts the wait at ten seconds. No worker execution is wired. Violates §7 and MP-PRO-070. Apply cancellation/deadline enforcement throughout awaited work and before the final success result.

**C4 · Medium · Known invalid cached lineage remains available.** `packages/protocol/src/inspect.ts:399`, `:404`. `cache-limits.ts` signs sequence 3 with a predecessor whose authenticated sequence is 1. With both transported, inspection rejects `SCHEMA_INVALID`. With the same predecessor supplied through cache, inspection returns `verified`, policy true, `available:1`, and `CONTINUITY_UNVERIFIED`. The predecessor is available and demonstrably inconsistent, not unknown. Violates MP-PRO-020 and MP-PRO-070(7,9); revalidate availability after loading lineage and distinguish absence from a failed relationship.

**C5 · Medium · Writers emit artifacts their reader rejects for decoded size.** `packages/protocol/src/codec.ts:129`, `:132`, `:139`; `packages/protocol/src/snapshot.ts:49`. `cache-limits.ts` uses `prepareSnapshot`/`assembleBundle` with two 525,000-character source records. In the primary rerun, the 1,053,778-byte canonical bundle produces a 4,393-character URL and 3,273-byte file; reading the URL returns `SIZE_LIMIT`. Both writer calls succeed. Signature lengths vary on regeneration, not the failure. Violates §6–7's shared 1 MiB ceiling and final publication bounds. Enforce decoded size before compression/export.

**C6 · Low · Some determinable budgets are checked after cryptography.** `packages/protocol/src/inspect.ts:175`, `:230`, `:315`; `packages/protocol/src/webauthn.ts:127`. `cache-limits.ts` uses a 262,145-byte Unicode HTML string and a manifest with 2,049 listings split across two publications. Both return `SIZE_LIMIT` only after two signature verifications. `$F/protocol-regressions.test.ts` shows correctly signed 4,097- and 4,250-byte client data rejected only after one key import by standalone `verifyProof`; the bundle schema does reject that proof size earlier. Violates §7's reject-before-expensive-work rule. This is the residual F2 issue, not the original false acceptance.

**C7 · Low · Error pointers do not identify the failing bundle member.** `packages/protocol/src/inspect.ts:196`; `packages/protocol/src/authority.ts:106`, `:117`, `:139`, `:143`. `$D/06-publication-revision-3.json` returns `SCHEMA_INVALID` with `/records/5~1record`, which identifies a nonexistent key `5/record`. `$D/07-mutated-retained-credential.json` returns `/authorityChain/1/body~1activeKeys`. Expected member paths are `/records/5/record` and `/authorityChain/1/body/activeKeys`. Passing several path segments as one key causes escaping. Violates MP-PRO-070's JSON-pointer error contract.

**C8 · Medium · Production Studio accepts an alternate origin port.** `apps/web/src/surfaces.ts:50`, `:65`; `apps/web/src/pages/studio/index.astro:14`; `apps/web/src/studio/setup.ts:15`, `:72`. Built Worker with `MANIFEST_ENV:production`, local HTTPS: `Host: studio.manifest.page:8443` returns 200 and `data-origin="https://studio.manifest.page:8443"`, fixed RP ID, and no local-test warning. Chromium virtual-credential enrollment and reload also succeed at `https://studio.manifest.page:4336`. The gate compares hostname/scheme, then propagates the request port into the verifier policy. Violates MP-PRO-041's exact origin, MP-ARC-005, and policy.json.origins. This is residual F5; no deployed custom-domain reachability is claimed.

**C9 · Low · Returned cached records are not frozen verification snapshots.** `packages/protocol/src/inspect.ts:369`, `:377`; `packages/protocol/src/schema.ts:278`. In `cache-limits.ts`, a custom cache returns an ordinary document object, then mutates it while answering the later source lookup. Inspection returns `verified`, policy true, `available:1`, but hashing the returned document no longer matches its reference. This requires a mutable adapter/caller; it is not an attack demonstrated through a static bundle or current IndexedDB integration. The API retains caller-owned objects across asynchronous checks. MP-PRO-070(9–10) and §6 require the bytes made available to match the authenticated reference. Copy/freeze the verified values or enforce and test an immutable adapter contract before integration.

## Earlier findings F1–F7

| Finding | Rerun and observed output | Judgment |
| --- | --- | --- |
| F1 | False key fingerprint, empty credential ID, and wrong algorithm each return `{ok:false,failure:"key-descriptor"}`; ordinary signed control returns `{ok:true}`. `webauthn.ts:127`, `records.ts:197`. | Fixed; §3.1 and MP-PRO-041(1). |
| F2 | Correctly signed client data of 4096 bytes succeeds; 4097 and original 4250 bytes return `client-data-size`, after one import. | Acceptance fixed; C6 remains. |
| F3 | Three original surrogate parser cases now throw actual `INVALID_JSON`; both re-signed malformed string/name cases and `1.5`, `-1`, `9007199254740992`, `1e3` return `client-data-malformed`; paired-surrogate control succeeds. | Fixed; MP-PRO-010 and the numeric amendment. The old parser export was renamed; the precise rerun avoids treating a missing-function TypeError as success. |
| F4 | Original 33-byte registration returns `authenticator-data-length`. Complete synthetic ID-substitution creation/assertion cases return `credential-mismatch` after 0/1 assertion calls. Normal enrollment succeeds; cancellation, replay, and corrupted signature reject. | Fixed; MP-PRO-030 and MP-PRO-041(6). Original synthetic provider needed `getTransports()` added to its test double for the current adapter. |
| F5 | Production mode rejects development HTTP/HTTPS hosts with 404; exact Studio HTTPS returns 200. Alternate HTTPS port also returns 200 and completes virtual enrollment. | Original development-host case fixed; C8 remains. |
| F6 | Wrong route returns 404; POST returns 405 with `Allow: GET, HEAD`. CSP, no-referrer, nosniff, and applicable Permissions-Policy are present. | Fixed; `worker.ts:22`, `middleware.ts:14`; MP-SEC-004/MP-PRO-082. |
| F7 | Generated Studio JavaScript returns 200 on supported hosts and 404 on `evil.test`; direct HTML fallback returns 404. Config uses `run_worker_first:true`. | Fixed; `worker.ts:31`, `wrangler.jsonc:6`; MP-ARC-005/006. |

## Reference agreement

PASS: `bun $R/builders.ts` built six distinct synthetic snapshots with `prepareSnapshot` and `assembleBundle`: empty profile, founding signer, two Unicode/source publications, added signer, retired founding signer, and sparse document export. All 18 JSON/file/URL representations were accepted by both implementations. Each was checked with `$PY -B spec/conformance/reference.py verify <artifact>`. Both reported one unavailable edition only for the sparse snapshot, and no real passkey validation.

`bun $R/mutations.ts` generated 5,779 single-field/member/array variations of all 11 corpus bundles, plus their 11 originals. `reference_batch.py` invokes the same reference decoder/verifier as its CLI. `compare.py` asserts complete case alignment and checks acceptance, stable codes, and unavailable-edition lists; valid, bad-hash, bad-signature, and deliberately differing comparison controls pass. Result: 5,630 agreements and 160 error-code differences; zero acceptance or availability differences. These mutations were not re-signed. The separately re-signed semantic probes below reached later checks.

The following is the complete set of the 160 differences, grouped by exact case sets. Fixture names omit `.bundle.json`. `increment` adds one; `changed` replaces a 43-character digest with 43 `A`s, otherwise appends `x`; `longer` appends the first array element. `Q` means `/records:reverse`, `/records:longer`, `/records/{0,1,2,3,4}/proof/index:increment`, and `/records/{1,2,3,4,5}/hash:changed`, each applied separately. Full inputs/results are in `$R/cases.ndjson` and `$R/differences.json`.

| Exact case set | Count | TypeScript / reference | Prose judgment |
| --- | ---: | --- | --- |
| Every fixture except `sparse` and `sequence-null-predecessor`: increment `/v`, `/snapshot/v`, `/authorityChain/{0,1}/body/v`, `/records/{0,1,2,3,4,5}/record/v`. | 90 | UNSUPPORTED_VERSION / SCHEMA_INVALID | TypeScript follows explicit unsupported-version handling, MP-PRO-050/070. |
| `sparse`: same version set, records indices 0–3 only; `sequence-null-predecessor`: `/v` and `/snapshot/v` only. | 10 | UNSUPPORTED_VERSION / SCHEMA_INVALID | Same; the preexisting sequence schema error masks the other mutations in that fixture. |
| `authority-discontinuity` × Q. | 12 | INVALID_AUTHORITY / INVALID_PROOF | TypeScript follows step 4 before step 6. Reference checks order/index uniqueness before authority. |
| `tampered-signature` × Q. | 12 | INVALID_SIGNATURE / INVALID_PROOF | TypeScript follows step 5 before step 6. |
| `wrong-origin` and `wrong-rp`, each × Q. | 24 | WRONG_ORIGIN / INVALID_PROOF | TypeScript follows step 5 before step 6. |
| `wrong-origin` and `wrong-rp`, each `/authorization/credentialId:changed`. | 2 | WRONG_ORIGIN / INVALID_PROOF | Both reject within proof verification. MP-PRO-041 does not mandate error precedence among simultaneous proof defects. |
| `tampered-record`: `/records:longer`, `/records/{2,3,4}/proof/index:increment`, `/records/{3,4,5}/hash:changed`. | 7 | INVALID_HASH / INVALID_PROOF | Both reject within step 6; the prose does not select precedence between different records' hash/order defects. |
| `authority-discontinuity`: `/authorityChain/1/approvals/1/signature:changed`; `missing-user-verification` and `wrong-origin`: `/authorization/signature:changed`. | 3 | SCHEMA_INVALID / respectively INVALID_AUTHORITY, INVALID_PROOF, WRONG_ORIGIN | TypeScript rejects noncanonical Base64url at its boundary. Reference schema accepts its alphabet/length and discovers another defect first. MP-PRO-012 requires rejection; exact code precedence needs a shared conformance rule. |

The 25 focused cases in `$D/cases.json` include 15 further differences, all identified in the following rows. The primary reran `bun $D/inspect.ts` and `$PY -B $D/reference_cli.py`. `OK` here means cryptographic acceptance, not browser content validation.

| Claimed difference | Observed TypeScript / reference; judgment against prose |
| --- | --- |
| `v != 1` | `01-version-two`: UNSUPPORTED_VERSION / SCHEMA_INVALID. TypeScript correct under MP-PRO-050/070; string `"2"` is SCHEMA_INVALID in both. |
| Malformed `p`/`e` | `02-bad-p-length`, `02-bad-e-length`, `02-bad-p-padding`: INVALID_TRANSPORT / SCHEMA_INVALID. TypeScript's transport classification fits MP-PRO-050/070. Canonical `p=AA` instead gives INVALID_GZIP in both. |
| Check `e` after step 7 against bound manifest | `03-e-only-in-unbound-manifest`: INVALID_TRANSPORT / OK. `03-e-unlisted-plus-invalid-signature`: INVALID_SIGNATURE / INVALID_TRANSPORT. TypeScript correct under §5.2, MP-PRO-050/070. Reference accepts membership in a second transported manifest and checks selection too early. |
| Do not strip URL whitespace | `04-trailing-space`, `04-internal-tab`: INVALID_TRANSPORT / OK. TypeScript follows the exact canonical URL contract, MP-PRO-050. |
| Reject impossible dates | `05-impossible-date`, signed `2025-02-29`: SCHEMA_INVALID / OK. TypeScript correct under MP-PRO-013. Real leap day and year-zero probe agree as accepted; no wider calendar-policy conclusion is needed. |
| Check available publication lineage | `06-publication-revision-3`, linked to revision 1: SCHEMA_INVALID / OK; revision 2 succeeds in both. TypeScript correct under §3.2. |
| Unique credential IDs; unchanged retained keys | `07-duplicate-credential` and `07-mutated-retained-credential`: INVALID_AUTHORITY in both. Already enforced by reference.py:538 and :553; not a divergence. Consistent with key identity and retained descriptors in §3.1/4.1. |
| Increasing sparse proof indices | `08-sparse-descending-indices`: INVALID_PROOF / OK with valid proofs over a reversed tree. TypeScript correct under MP-PRO-040 and §6. Omitted global order is unknowable, but supplied sorted hashes must retain relative index order. |
| Snapshot/authority `publisherHash` agreement | `09-snapshot-publisher-hash-mismatch`: INVALID_AUTHORITY / INVALID_HASH. TypeScript explicitly applies §3.1/4.1/5.2 at step 5; reference ultimately rejects the falsely labeled PublisherRecord. No acceptance gap established. |
| Every publication/edition belongs to this publisher | `10-unlisted-foreign-publication`, `10-unlisted-foreign-edition`: SCHEMA_INVALID / OK. TypeScript enforces publisher relationships throughout the share under §3.5 and MP-PRO-070(7); reference checks only catalog-reachable records. |
| Every available reference has its expected kind | `11-wrong-document-kind-missing-source`: SCHEMA_INVALID / OK-unavailable. Complete-dependency control rejects SCHEMA_INVALID in both. TypeScript correct under §3.3/3.5 and MP-PRO-070(7); an unrelated absent source cannot excuse a known wrong document kind. |
| Source affects availability | `12-omit-source-only`: OK-unavailable in both. Reference.py:653 already includes sourceHash. No interoperability difference; a declared included-source dependency remains incomplete under §6. |

These prose-correct differences still prevent a universal same-code compatibility claim. Reference corrections and shared precedence fixtures need an accepted contract update; this review did not alter the archived specification.

## MP-PRO-070 coverage

| Step | Implementation and result |
| --- | --- |
| 1 | `codec.ts:151 parseFragment`, `:189 decodeTransport`: URL, compressed URL/file bounds checked before decompression. PASS. |
| 2 | `codec.ts:82 gunzipBounded`, `:177 strictUtf8`: bounded output and strict decoding. UTF-8 is executed on entry to step 3 before parsing. PASS. |
| 3 | `codec.ts:211 parseCanonicalJson`, `json.ts:31 parseProtocolJson`, `schema.ts:344 parseBundle`: canonical bytes, duplicates, depth, exact schemas. PASS apart from C6's later cumulative/UTF-8 budgets. |
| 4 | `inspect.ts:149 verifyBundle`, `authority.ts:76 verifyAuthorityChain`, `records.ts:197 isValidKeyDescriptor`: fingerprints and contiguous authority. PASS. |
| 5 | `inspect.ts:159 verifyBundle`, `records.ts:189 snapshotHash`, `authority.ts:58 requireProof`, `webauthn.ts:122 verifyProof`: signed authority/snapshot binding. PASS. |
| 6 | `inspect.ts:167 verifyBundle`, `merkle.ts verifyInclusion`: record hashes, sorted entries, strict proof consumption and indices. PASS. |
| 7 | `inspect.ts:190 verifyBundle`, `:225 recordProblem`, `:293 validateCatalog`: relationships, metadata, types and included lineage. PASS; cache extension has C4. |
| 8 | `inspect.ts:338 applyContentPolicy` injects a callback; `content/src/validate.ts:247 validateInertHtml` exists separately. Production adapter and raster validator are not wired. Without a callback the unsafe fixture returns `verified`, policy false. With actual HTML checking it is content-rejected. This is incomplete production coverage, not evidence that the callback was bypassed for included content. |
| 9 | `inspect.ts:358 resolveAvailability`: hashes/types checked against signed references, metadata rechecked, then cache policy. Partial; C1–C4/C9. |
| 10 | `inspect.ts:125` returns separate crypto, policy, availability and continuity results. No render/commit integration in core/reader skeletons. C3 permits late success; C1 permits incorrectly asserted policy success. |

## Every §7 resource limit

| Bound | Enforcement or gap |
| --- | --- |
| Complete URL 32,768 ASCII characters | `codec.ts:139 encodeBundleUrl`, `:151 parseFragment`; 32,769 rejected SIZE_LIMIT before decompression. PASS. |
| Warning above 8,192 | `limits.ts:7 shareUrlWarningCharacters` only; no warning-producing API/UI. Missing integration. |
| URL gzip 24,000 bytes | `encodeBundleUrl`/`decodeTransport`; 24,001 rejected before decompression. PASS. |
| Decoded bundle 1,048,576 bytes | `gunzipBounded`/`decodeTransport`/`parseCanonicalJson`; +1 rejected before hashing. PASS reader; writer fails C5. |
| Transported records 512 | `schema.ts:349 parseBundle`, `snapshot.ts:52 prepareSnapshot`; 513 rejected before digest/signature calls. PASS. |
| Snapshot leaves 65,536 | `schema.ts:299 parseSnapshot`, `merkle.ts verifyInclusion`; 65,537 rejected before cryptography. PASS. |
| Proof siblings 16 | `schema.ts:331 inclusionProof`, `merkle.ts verifyInclusion` with exact consumption. PASS. |
| Authority transitions 32 | `schema.ts:285 parseAuthorityRecord`, `:348 parseBundle` allows 33 certificates; `verifyAuthorityChain` checks contiguous epochs. PASS. |
| Active credentials 8 | `schema.ts:287 parseAuthorityRecord` and authority verification. PASS. |
| Publication listings 64 | `schema.ts manifest` bounds publications before cryptography. PASS. |
| Total edition listings 2,048 | `inspect.ts:315 validateCatalog`; per-list schema bounds also exist. Enforced late across publications, C6. |
| HTML 262,144 UTF-8 bytes | `inspect.ts:230 recordProblem`; content `validateInertHtml` also checks before its parser. Protocol checks bytes late, C6. |
| JSON nesting 32 | `json.ts:55 parseProtocolJson`; 32 parses, 33 gives SIZE_LIMIT before cryptography. PASS. |
| Rendered nodes 20,000 | `content/src/validate.ts:70 TreeBuilder.count`; actual validator accepts 20,000 and rejects 20,001. PASS standalone, requires step-8 integration. |
| Rendered nesting 32 | `content/src/validate.ts:96 TreeBuilder.start`; accepts 32, rejects 33. PASS standalone, requires integration. |
| Input image 20 MiB/20 million pixels | No image-input pipeline implemented. Missing. |
| Published raster 16,384 bytes/1,024 edge | `schema.ts asset` bounds data, byteLength, width, height; `recordProblem` checks decoded length. Actual format/dimension/animation validation is an unwired callback obligation. Partial. |
| Assets per edition 3 | `schema.ts edition` bounds unique assetHashes; `recordProblem` sorts. PASS count; usage validation has C1. |
| Decoded asset pixels 12 million/bundle | `inspect.ts:199 verifyBundle` sums included records only. Fails C2 with cache. |
| clientDataJSON 4,096 bytes/proof | `schema.ts:315 parseWebAuthnProof`, `webauthn.ts:128 verifyProof`/`checkClientData`. Rejection correct; direct-call order C6. |
| Authenticator data exactly 37 bytes | `schema.ts:316 parseWebAuthnProof`, `webauthn.ts:151 verifyProof`. PASS. |
| DER signature 8–72 bytes | `schema.ts:317 parseWebAuthnProof`, `webauthn.ts:101 derSignatureToRaw`: strict minimal scalars, range and trailing-byte checks. PASS. |
| Credential ID 1–1,024 bytes | `schema.ts keyDescriptor`/`parseWebAuthnProof`, `records.ts:197 isValidKeyDescriptor`. PASS. |
| File gzip 2 MiB | `codec.ts:82 gunzipBounded`; 2,097,153 bytes rejected before decompressor construction. PASS. |
| Gzip header 1,024 bytes | `codec.ts:40 gzipHeaderLength`; 1,024 reaches decompression, 1,025 yields SIZE_LIMIT with zero decompressor calls. PASS. |
| Processing 10 seconds; worker/cancellation | `inspect.ts:106 deadline` only supplies intermittent checkpoints. Missing worker and hard deadline; C3. |

Cache authentication is transitive as permitted by §6: a cached edition can be authenticated by its hash in the signed manifest even without its own transported leaf. Correct cached bytes restore availability; altered bytes and wrong record kinds remain unavailable. A missing declared source also remains unavailable. These passed. The stronger claim that every returned available record is policy-valid in its final context or immutable after checking is false in C1/C9. Without `contentPolicyValidated:true`, the `verified` status alone is insufficient for rendering.

## Execution evidence and limits

- `bun run check` exited 0, including archive checksums and package/Astro type checks; Wrangler emitted a local log-path permission warning. `bun run test` exited 1 because the new core/reader/editor skeletons have no tests. Actual suites passed: protocol 200/200, content 422/422, browser adapters 46/46. This is not a green workspace test run.
- `$PY -B spec/conformance/reference.py check` passed 121 checks. No specification/traceability files changed, so specification regeneration was neither needed nor run.
- `bun test $F/protocol-regressions.test.ts`: 4/4 tests, 27 assertions. Original six generic regressions also pass, but the obsolete parser import makes their F3 result insufficient; the precise current-API probes above establish it. `bun $F/enrollment.ts` executed the complete signed synthetic enrollment cases.
- Built with `ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=$F/build-wrangler.log bun run build`. Ran `WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=$F/<mode>-wrangler-debug.log bunx --no-install wrangler dev --config dist/server/wrangler.json --local --ip 127.0.0.1 --port 4336 --inspector-port 9236 --persist-to $F/state-<mode> --show-interactive-dev-session=false` from apps/web; production added `--var MANIFEST_ENV:production`; HTTPS added `--local-protocol https --upstream-protocol https`. `$F/local-http.sh`, `$F/production-http.sh http`, and `$F/production-http.sh https` retain exact HTTP probes.
- With `CHROME=/Users/iam/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`, `BASE_PORT=4336 STUDIO_URL=http://studio.manifest.localhost:4336/ CHROME_PATH=$CHROME TMPDIR=$F bun run test:e2e` passed 16 HTTP tests and seven CDP checks. `STUDIO_URL=https://studio.manifest.page:4336/ CHROME_PATH=$CHROME TMPDIR=$F bun $F/studio-enroll-alt-port.ts` passed ten CDP checks. These are browser virtual-authenticator evidence, not real-device/provider qualification. Review-owned servers were stopped.
- Generated Worker config contains only ASSETS and environment variables, no KV/session, Images, D1 or R2; `astro.config.ts:6` disables sessions and uses passthrough images. Deployed bindings, devices, physical printing, actual raster browser decoding, and full production reader/storage integration were not tested. No network content fetch or production deployment was performed.
- Prove It Works shaped the review by requiring executed reproductions and primary reruns of cache/limit probes. Type System Discipline kept runtime validation separate from declarations. The scoped comment audit made no edits; C9 demonstrates the limitation in the claim that returned cached records are authenticated. Throughput checkpoint: n/a, read-only investigation.

Selected SHA-256 evidence bindings:

```text
e043d547783288be5e35c22525c02a4d9156e44d158b744699be438ed564054f  R/cases.ndjson
e8ea18bf582fd2adbc7f9afde7809ba21b6dd5ad1750a5e7f056a6c2ef146d99  R/differences.json
20730f6b8db5106bb5c683e266924f7409e73ec4bc9b69336f5da87cad191ec0  R/builders.ts
6e7846392bb705d0998346823bcb63976f6cec1c26c83fb50904d8c47ffc32e5  R/reference-builders.json
b39d974055a122f5f333221ca0a44d949ae0f023915bf080fe5583ac543dd51c  C/cache-limits.ts
2a88f4f8fce160c94a114f8c2fb28fe00c92a80ae1dcf6c6bebcebbdbadcb28f  C/gates.ts
5cc41405b621d2522acf19dedf5ea972352251027911033968140cf293dd8e84  F/SHA256SUMS
ed3a9aab62b191ea444cea58e46da38a7b8c2bb9249e89ad6c8ca014d536b219  apps/web/dist/server/entry.mjs
d82be2c527dacb5fbef751a32b8a3b6f5bba118bd246363a4d7333fa36ed42df  apps/web/dist/server/wrangler.json
```

Next action: coordinator assigns C1–C9, completes the production content/worker adapters, and resolves the documented reference differences through accepted contract updates. Rerun these probes on the resulting candidate and obtain independent review before closing affected gates. No factory task or release gate was advanced by this review.
