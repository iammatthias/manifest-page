# Protocol v2 and passkey-derived value-key conformance review

Model: `gpt-6-astra`, provider `openai` (current turn metadata); thread `01a21970-40d7-7a40-a5de-a48a8e53b3e8`; turn `01a21970-5eb3-7012-ada6-29f3099ba1f8`.
Reviewed revision: `b0864f2bba959c85954e873c016aaa0057c3b7a4`, 2026-11-26. Parallel subreviews: `/root/format_vectors`, `/root/trust_rules`, `/root/earlier_findings`.

**Result: changes requested.** Four new differences: one medium, three low. The PRF derivation, cross-key rejection, tagged-value refusal, and targeted write/read journeys matched the amended design. No critical/high finding or foreign-key signature acceptance was demonstrated. This is conformance evidence, not release approval.

The review used `git archive b0864f2b | tar -x -C /private/tmp/manifest-v2-review.jUHGRc`, not the moving checkout. `bun install --frozen-lockfile` succeeded there with a cloned local Bun cache after default-cache EPERM and registry proxy failures. Contracts were DESIGN, its schemas/vectors/policy/operations, amendments, and applicable immutable spec requirements. Later accepted sections supersede withdrawn formats. The four excluded build/design-32 reviews were consulted to avoid repeating their findings. Only this report is written in the shared checkout; probes, dependencies and build output are temporary.

## New findings

**VK-1 · Medium · Same-head backup merge silently loses pending settings.** `packages/core/src/backup/logs.ts:393`, `packages/core/src/backup/import.ts:432`.

- Input: A publishes `Original` / `o1`; B restores that backup. A publishes `Added separately`, then updates Original's title to `Pending title in backup` and expiry to `86400` without signing. A exports through the ordinary API; B previews and merges that honest backup.
- Observed twice: preview `conflicts: []`; apply succeeds; the new publication restores, but Original remains `title: "Original", expiry: null, settingsWait: false`. The file's pending settings are neither kept nor reported. Expected assertion receives `Original` instead of `Pending title in backup`.
- Cause: a same-head log enters `followed` only when it brings rows or a missing proof; pending-settings restoration requires `followed && record`.
- Contract: DESIGN **29.8**, settings bullet: differing file settings are retained unsigned, awaiting a signature. **32.4** also requires showing restored unsigned settings. No signed-state corruption or standing escalation was observed.
- Reproduction: `bun test /private/tmp/manifest-trust-own.test.ts`, third test; two other own trust cases pass. Exact ordinary-API sequence is in that hashed probe.

**VK-2 · Low · Packing changes unrecognized clientDataJSON bytes.** `packages/protocol/src/v2/frame.ts:296`, `:303`.

- Input: clone `vectors/link.json.vectors[0].link`; Base64url-decode `authorization.clientDataJSON`, replace the first byte of `studio` with `0xff`, and Base64url-encode it again. `parseLink` accepts the schema.
- Observed: `unpackJson(await packJson(input))` changes that byte to `ef bf bd`; clientDataJSON grows **141 → 143 bytes**. Nonfatal UTF-8 decoding makes the altered text qualify for tag 6. The expected whole-byte fallback is not used.
- Contract: DESIGN **21.4 / MP2-104** and **21.5 / MP2-105** require exact reproduction before choosing a tagged form. This is malformed-input transport corruption, not acceptance of a forged proof.
- Reproduction: `bun format-review-probe.ts`, `invalid-utf8-schema` and `invalid-utf8-roundtrip` outputs.

**VK-3 · Low · ASCII HTML over the byte limit has the wrong error code.** `packages/protocol/src/schema.ts:211`.

- Input: the same link fixture, DocumentRecord.html replaced with `"A".repeat(262145)`; inspect its canonical JSON. Control: `"é".repeat(131073)`.
- Observed: ASCII returns `SCHEMA_INVALID` at `/records/2/html`; the multibyte control returns `SIZE_LIMIT`. The string-length guard runs before the explicit byte-limit guard at line 213.
- Contract: DESIGN **8 / MP2-070 step 3** expressly assigns `SIZE_LIMIT` to HTML exceeding 262,144 UTF-8 bytes. Both inputs are refused before cryptography; the difference affects error-code interoperability.
- Reproduction: `bun format-review-probe.ts`, `document-size-code` outputs.

**VK-4 · Low · Generic JSON with an own `__proto__` member does not round-trip.** `packages/protocol/src/v2/frame.ts:169–173`.

- Inputs: `JSON.parse('{"__proto__":{}}')` and `JSON.parse('{"__proto__":null}')`.
- Observed: `packJson` succeeds; `unpackJson` returns `INVALID_JSON: pack frame: not the canonical frame of the link it encodes`. Rebuilding a map by assignment into `{}` invokes its prototype setter. `{"constructor":1}` is a passing control.
- Contract: DESIGN **21.3 / MP2-103** promises unchanged packing/unpacking for every JSON value of nonnegative safe integers, including maps with other member names. These inputs are not valid protocol records; rejection is safe. They are additional encode/decode non-roundtrips requested by the brief.
- Reproduction: `bun format-review-probe.ts`, `special-member` outputs.

## Correct checks

- **Vectors:** all 15 files exercised: records (9 plus 22 branding), trees (12), inclusion (16), consistency (17), link (14), transport (60), client-data (19), pack (3 plus 2 branding), merges (5), head-key (26), claim (17 heads, 6 closes and identity/commitment cases), expiry (14), value8 (33), head (valid plus 2 refusals), pages (2 withdrawn arithmetic cases). Stated encodings, lengths, digests and expected refusals matched.
- **Independent round-trips:** all 82 nested Link objects across the vectors and 31 canonical record/branding rows reproduced identical canonical bytes; four additional asset/source/certificate/proof values also round-tripped. No vector round-trip failure was found.
- **Noncanonical records:** 35 values, 74 refusals, covering every current record kind plus certificate/proof and withdrawn Page/Node/Frontier; whitespace-altered canonical JSON and nonminimal CBOR tag/map-length arguments returned `INVALID_JSON`.
- **Tree and head commitments:** independently recomputed 22 tree-page digests and both withdrawn page digests, including the swapped-editions computed digest; valid head verifies and both invalid head cases return `INVALID_PROOF`. Section 31's two-level head/close commitment vectors match.
- **Compression:** dictionary digest, canonical frames, deterministic DEFLATE bytes and complete URLs match; interoperability tests also decode with zlib.
- **PRF derivation:** independent Node `createHash`, `hkdfSync` and `createHmac` agree with production: SHA-256 of UTF-8 `manifest:prf:value-key:1`, HKDF-SHA-256 with 32 zero salt bytes, info `manifest:value-mac:1` for a 256-bit HMAC key and `manifest:value-key-check:1` for 16 bytes. WebCrypto derives the MAC key with `extractable: false` (§32.19).
- **Envelope:** format byte 8, 81-byte header, MAC input `UTF-8("manifest:value:8") || 00 || keyCheck || previous || stream`, and tag-excluding value name all match the text and independent calculation (§32.19).
- **Two software passkeys:** credential secrets `a1` repeated 32 times and `b2` repeated 32 times produced distinct synthetic PRF outputs and key checks `377217822c6225e0baa1302f796646ac` / `55b35accfb5d57676ad0a3123b14294c`. A's 614-byte value opens under A; under B it returns `value-key` with zero MAC-verification calls. Replacing its check with B's returns `value-mac`. These are software fixtures, not production passkey ceremonies.
- **Refusal before decoding:** an altered tag returns `value-mac`; a junk DEFLATE stream under a bad tag also returns `value-mac`, but under a valid tag returns `body-malformed`. A 524,289-byte value returns `value-format` before calling MAC verification. Core planted-alone/twin/wrong-key tests take and list nothing, leave the copy `ahead`, and offer no ordinary overwrite (§32.6 as amended by §32.19).
- **Older formats:** first bytes 6 and 7 return `value-format` at protocol and `older-format` at core, with no fallback; the browser journey verifies confirmation, cancel preserving bytes, explicit replacement to format 8, and no replacement when no publication is held (§32.20/32.21).
- **PRF call-site audit:** manually traced every `navigator.credentials.create/get`, extension constructor and PRF-result use in application sources, in addition to the scan. Studio evaluates PRF only through `createExtensions` and `readExtensions`; head/close/authority/key-accept/save calls do not. The intentionally separate local/staging probe evaluates its own purpose string. Read assertions/results are not serialized into public proofs (§32.19 part 3).
- **Read/write discipline:** core `sessionFor` requires the correct credential/key session; a bare merge cannot establish one; no-session hosts receive `write: null`; lapsed/changed/keyless sessions fail the tap guard; unsuccessful writes invalidate the basis and successful writes do not refresh read time. Targeted core/session tests pass (§32.16, amended §32.18/32.21).
- **First-write qualification:** “read always precedes write” has the explicit §32.19 first-visit exception: a supported creation PRF result may establish `NO_VALUE` without a get/read (`read.ts:267–273`). Otherwise the local journey observed create+PRF → read+PRF → write without PRF, then a second browser listed the entry after one read. Freshness uses the amended 8-hour/30-minute rule, not §32.16's superseded 4-hour/15-minute numbers.
- **Standing:** voucher indices, writer copying, inclusion of the read passkey, retirement lowering standing, removal of a vouch on rebuilt heads, unsigned-file behavior and refusal to export a vouched head as a proof pass the focused standing/vouched suites (§32.4/32.8).
- **Own trust input 1, §29.4:** a valid tagged value carries one genuine close and one copied proof with a different commitment. Exactly one closes; `closed: 1`, remaining titles `["Invalid close","Kept"]`.
- **Own trust input 2, §29.7:** seven shared entries, two new on A, three on B; A merges B's proven head. Result `forkPoint: 7`, moves `8→11`, `9→12`, total size 12; no common entry is republished or lost.
- **Own trust input 3, §29.8:** same-head backup with pending title/expiry and a separate added publication fails as VK-1. These three combinations were selected because existing trust tests emphasize retired closes, shorter fork prefixes and fresh restores.
- **API contract:** all v2 operation definitions have successful fixtures; the targeted value-operation request/response schema cases pass (12 tests). No schema or fixture was regenerated.

## Limits and order

| Section 10 resource | Checked result |
| --- | --- |
| Head size 65,536; inclusion 16; consistency 32 | Bounds and boundary vectors pass; excessive counts refused before tree/proof work. |
| Link records ≤9 | Schema and frame derivation guards reject excess before hashes/signatures. |
| URL 32,768 chars; packed payload 24,000 B; decoded 1 MiB | Transport checks precede decode; inflater bounds output; rebuilt canonical JSON is bounded. |
| File 2 MiB packed; 8 MiB decoded | Compressed cap precedes inflate; output and reconstructed JSON caps hold. |
| Certificates 33; active keys 8; approvals 9 | Schema and pre-derivation guards pass; nine-key packed and JSON probes perform zero hashes/signatures. |
| HTML 262,144 B; raster 16,384 B/1,024 edge; ≤3 assets | Rejected before relevant work; HTML has VK-3's code mismatch. Four-asset and edge-1,025 probes perform zero hashes/signatures. |
| Client data 4,096 B; credential 1,024 B; auth data 37 B; DER ≤72 B | Bound tests pass; credential-1,025/auth-38/DER-73 JSON probes perform zero hashes/signatures. |
| Pixels ≤12 million | Summed before raster validation at `v2/inspect.ts:191–200`, as amended step 8 requires; a live link's ≤3 images of ≤1,024² cannot exceed this total. |
| JSON depth 32; frame depth 64/items; 10-second processing budget | Depth/item/input-length checks and deadline/cancellation tests pass, including deferred crypto and terminating a spinning Worker. |
| Page size, sidecar counts/settings, two-record publication links | Withdrawn by amendments; retained vector arithmetic checked, but these are not accepted live inputs. |

§21.5 expressly permits one oversized string to be hashed during bounded frame reconstruction before schema rejection; that is not the old C6 ordering defect. No exhaustive resource fuzzing was attempted.

## Earlier findings rerun

| Earlier finding | Current result and evidence |
| --- | --- |
| Protocol C1 / recovery C1 residual | **Now matches:** context-specific asset sets; actual reader refuses unused listed PNG with `CONTENT_POLICY_VIOLATION`; used controls verify. |
| Protocol C2 | **Now matches:** 13,631,488 transported pixels reject `SIZE_LIMIT` before raster work; cached controls make only the over-budget editions unavailable. |
| Protocol C3 / recovery C3 residual | **Now matches:** delayed digest/importKey/verify/cache/policy and abort produce retryable `PROCESSING_LIMIT`; actual Bun module Worker verifies, spinning Worker terminates. Browser wiring traced; no new browser timing qualification. |
| Protocol C4 / recovery C4 residual | **Now matches:** sequence gap and wrong-type predecessor reject; cached counterparts mark the edition unavailable with `SCHEMA_INVALID`. |
| Protocol C5 | **Now matches:** two 525,000-character sources reject in preparation and URL/file writers with `SIZE_LIMIT/reduce-input`. |
| Protocol C6 / recovery C6 residual | **Now matches for prior inputs:** Unicode HTML/catalog/pixel overages and standalone auth-38/DER-73 reject before crypto. VK-3 is a separate ASCII error-code discrepancy. |
| Protocol C7 | **Now matches:** all five pointer regressions resolve to actual members. |
| Protocol C8 | **Now matches at gate level:** production `https://studio.manifest.page:8443/` is undefined; exact origin and default `:443` are Studio; 27 surface tests pass. No new production Worker/deployment claim. |
| Protocol C9 | **Now matches:** cache mutation during source lookup cannot mutate the returned frozen document. |
| Wave2 1 | **Now matches on checked codec path:** original missing/fake/dimension-mismatch/unused asset inputs give `INVALID_ASSET` on encode/decode with actual reference checking; without that callback status is explicitly `unchecked-references`. |
| Wave2 2 | **Now matches:** mutation after encoding starts leaves title `After midnight`; returned/decoded digest both `pVguO1rfV0e1zrz5FYzxBhPviC4P2mjKCw1Hv4hkUWo`. |
| Wave2 3 | **Now matches:** malformed/gapped/foreign/wrong-version authority histories refuse before any nonce-supplier call. V2 intentionally permits absent epoch-zero approval under §24.12. |
| Wave2 4 | **Now matches:** zero/nine-key transitions reject `SCHEMA_INVALID`; wrong version rejects `UNSUPPORTED_VERSION`; 33rd transition rejects; completion revalidates. |
| Wave2 5 | **Now matches:** four original malformed mailto examples reject; quoted-local and encoded-domain-literal controls accept. |
| Wave2 6 | **Now matches:** actual NUL in angle, bare and definition destinations yields `unsafe-link`. |
| Wave2 7 | **Now matches:** `https://example.com:000443/` accepts and compiles. |
| Wave2 8 | **Now matches:** all three former false refusals compile (74/4,035/9,008 HTML bytes); former invalid-fence expensive cases are rejected by the budget check. |

V1 cache/snapshot behavior remains in the library for the immutable corpus and was rerun there; §29.10 excludes those old links from product pages. Previously closed F1–F7 browser reenactments and Wave2's informational synchronous-editor latency measurement were not repeated.

## Execution evidence and remaining limits

All commands below ran in the extracted snapshot. Batch counts overlap; they are not a unique-test total.

```sh
bun test packages/protocol/test/v2/{records,tree,link,wire,pack,head-key,claim,compare,expiry,value8,json-schema,limits,frame-errors,item-bounds,policy}.test.ts
# 436 pass, 0 fail (15 files).
bun format-review-probe.ts
# All vector/record round-trips and bound probes pass; VK-2/3/4 outputs reproduced, including a primary-review rerun.
bun /private/tmp/manifest-v2-review.jUHGRc-key-probe.ts
# Independent Node crypto, two software passkeys, envelope order: pass.
bun test packages/protocol/test/v2/{value-key,value8}.test.ts packages/core/test/v2/{standing,one-value}.test.ts tests/unit/{prf-scan,pin,session,write-refusal,wrong-key}.test.ts
# 160 pass, 4 todo, 0 fail; todo declarations are T-K3/4/6/7, with scan and targeted journey counterparts executed separately.
bun test packages/core/test/v2/vouched.test.ts
# 23 pass, 0 fail.
bun test packages/core/test/v2/{trust-close,trust-fork}.test.ts packages/core/test/restore-trust.test.ts
# 13 pass, 0 fail.
bun test /private/tmp/manifest-trust-own.test.ts
# 2 pass, 1 fail (VK-1), reproduced by primary reviewer.
bun test packages/protocol/test/{cache-regressions,budgets,deadline,transition,draft}.test.ts packages/content/test/{wave2-links,budget}.test.ts
# 249 pass, 0 fail.
bun test packages/reader/test/{policy,worker}.test.ts packages/protocol/test/{pointers,transport-regressions,proof-regressions}.test.ts
# 31 pass, 0 fail.
bun test tests/unit/surfaces.test.ts
# 27 pass, 0 fail.
bun /private/tmp/manifest-prior-probe.ts
# Original-input reruns: exit 0.
bun test packages/core/test/api-fixtures.test.ts -t 'version 2 definition|value\.'
# 12 pass, 136 filtered out, 0 fail.
bun run check:spec
# Immutable spec checksums pass.
ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=/private/tmp/manifest-v2-review.jUHGRc-wrangler.log bun run build
# Pass; build ID 6e7c287f8ee069c7.
```

Local preview: from `apps/web`, `WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=/private/tmp/manifest-v2-review.jUHGRc-serve-wrangler.log USAGE_HASH_KEY=local-review-only-key ./node_modules/.bin/wrangler dev --port 8894 --inspector-port 19494`. Sandbox loopback denial was resolved by approved local execution. Generated bindings contain ASSETS, USAGE D1 and USAGE_LIMIT, no KV/session/Images/R2 or second database.

Browser commands: `BASE_PORT=8894 CDP_PORT_OFFSET=3100 CHROME_PATH=/Users/iam/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell bun tests/e2e/<name>.ts`, for **prf-read-first**, **key-k7**, **older-format**: all pass with no recorded console errors, exceptions or CSP violations. Chromium virtual authenticators plus synthetic large-blob/PRF adapters; not Safari, real provider sync, or unattended production credentials. No staging requests were made. Browser helpers killed their own child processes; server/worker PIDs 50416, 50418, 50429, 50432, 50433 were terminated explicitly and absence verified.

SHA-256 evidence (temporary artifacts, no source patch):

| Artifact | SHA-256 |
| --- | --- |
| `format-review-probe.ts` in snapshot | `0a608d43de47ac5dd92679d4eeeab2be331ea75857f0f31b9c38948fca49b7e7` |
| `/private/tmp/manifest-v2-review.jUHGRc-key-probe.ts` | `b1759c224d2f18ff848b0c0fbf9e5fd03df34c1ecfafef51b41f091eab0be1d4` |
| `/private/tmp/manifest-trust-own.test.ts` | `f638175cd029c9195f90b46812d2a37bf8bde931a9727d43787bbfbe1810e8fe` |
| `/private/tmp/manifest-prior-probe.ts` | `0880a1816c0ee9600f4a4236ecca3f23e7fc9a4b690271e6c27145dce251f806` |
| Snapshot `apps/web/dist/server/entry.mjs` | `1948bb065594c396fbd418bdaaf7fba9e5140d2be8cefb32ccfd1941f03896e1` |
| Snapshot generated `wrangler.json` | `f3351f26ecf4071a2747d5b818cc41fbce68c7ccd15fa1b0d1c759b2b5e44171` |
| `/private/tmp/manifest-v2-review.jUHGRc-prf-read-first.log` | `a14c1a683767187b035ed1540ebbb22206a0cdd080df9c63a42f1261609a6955` |
| `/private/tmp/manifest-v2-review.jUHGRc-key-k7.log` | `bfaf46474a9835095c33198da3cc80593bf5777a27bcd279cba89ea65f9174bc` |
| `/private/tmp/manifest-v2-review.jUHGRc-older-format.log` | `2a8d34cf516ef654547a7a572c08d2642b99a29abb651f2781fe0dca772c0f60` |

Not checked: exhaustive fuzzing/all possible noncanonical mutations, complete UI/accessibility/device matrix, actual provider PRF stability or roaming/hybrid behavior, deployed headers/bindings/rollback, Python reference rerun, full repository check/test/e2e sweeps. Checksum validation is distinct from application and synthetic/browser evidence. No native/device or release gate is closed.

Next action: coordinator assigns VK-1–VK-4, obtains a new candidate and independently reruns these exact inputs; retain the separate device/provider gates. No fixes or integration were performed in this review.
