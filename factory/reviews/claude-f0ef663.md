# Review of f0ef663: protocol, content, browser storage

Reviewer: Claude (independent; wrote none of this code). Scope: `packages/protocol/src`, `packages/content/src`, `packages/adapters-browser/src/storage` and `apps/web/src/studio/setup.ts` at f0ef663. HEAD has since moved to 9c8eec8, but none of the three packages changed, so every finding below still applies at HEAD. Probes live outside the repo in `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/probes/`. Below, `probes/` means that directory. Package tests at f0ef663: protocol 200, content 422 and adapters-browser 46, all passing.

## Verdict

No case was found where `inspectBundle` returns `verified` for content the publisher did not sign. Inert-HTML validation held against Chromium's own parser. Three Medium defects should be fixed before the reader and the draft surface build on this code:

- `Uint8Array.prototype.toHex` makes verification crash on runtimes that lack it.
- The Markdown compiler is quadratic in its own heading-id code, on input an attacker can send as a draft link.
- A cached edition skips content-policy context. Codex found this independently.

There are also five Low findings. Codex's concurrent review (`factory/reviews/codex-protocol-conformance.md`) has further protocol items. They are validated in the section on Codex items below.

## Findings

### F1 Medium: signature parsing crashes where `Uint8Array.prototype.toHex` is missing
- `packages/protocol/src/webauthn.ts:114` (`BigInt(\`0x${magnitude.toHex()}\`)`). The same method is used at `apps/web/src/studio/setup.ts:30`.
- Repro (`probes/f1.mjs`): `bun build src/index.ts --target=node`, then on Node v22.23.4 call `inspectBundle({form:'file'})` on `spec/conformance/fixtures/valid.manifest`. Observed: `TypeError: magnitude.toHex is not a function at derSignatureToRaw`. The error is not a `ProtocolError`, so it escapes `inspectBundle` (`inspect.ts:133-135` rethrows) and the caller gets no structured result. The same probe returns `verified` in Bun 1.4.4. Chromium 153 has `toHex`.
- Spec: ARCHITECTURE MP-ARC-002 says protocol checks must run outside a browser, and the CLI is one of the targets. PROTOCOL §9 requires stable error objects. Medium rests on the Node and CLI exposure. Browser exposure was not tested: any engine without `toHex` fails every signature. A 64-byte manual hex conversion removes the dependency.

### F2 Medium: `compileMarkdown` is quadratic in its own heading-id loop, and draft links reach it
- `packages/content/src/markdown/compile.ts:94-103`. For each repeated heading, the loop rescans suffixes `-2, -3, …` and does a slice and a regex replace on every step. That makes n identical headings cost O(n²). The loop runs before the node budget is checked.
- Observed (Bun, this machine):

  | Input | Size | Time |
  | --- | --- | --- |
  | 8,000 distinct headings | 69 KiB | 181 ms |
  | 8,000 copies of `# a` | 39 KiB | 3.0 s |
  | 16,000 copies of `# a` | 78 KiB | 16.4 s, then `limit-exceeded` |
  | 16,000 copies of a 64-character heading | 1 MiB | 18.6 s |

  `fromMarkdown` alone takes 61 ms of the 3.7 s total for the 8,000-copy case, so the cost is the compiler's loop, not micromark. The micromark quadratic in the trail is confirmed separately: 16,000-level nested emphasis (31 KiB) took 11.2 s.
- Reachability: DRAFTS MP-DRF-005 sends a received draft link through "the normal compiler" on the public `/draft` surface. A DraftShare decodes to as much as 1 MiB from 24,000 compressed bytes, and `'# a\n\n'.repeat(n)` compresses to almost nothing. A hostile link can therefore freeze the recipient's tab. The trail's note that "signed editions never reach the compiler" is true but does not cover draft links.
- Bound the caller needs: no size cap inside the 1 MiB DraftShare limit works, because about 30 KiB of hostile input already passes 10 s on this machine (measured: 16 KiB nested emphasis took 2.3 s and 31 KiB took 11.2 s). `compileMarkdown` is synchronous and has no abort hook. The caller must run it in a Worker and `terminate()` it at the 10-second ceiling (PROTOCOL §7: "Long operations run in a worker with cancellation"). Separately, a per-base counter `Map` would make the heading loop O(n).

### F3 Low: the gzip decoder accepts trailing data and a second member on Node
- `packages/protocol/src/codec.ts:86-87, 77-81`. The decoder relies on `DecompressionStream('deflate-raw')` rejecting bytes after the end of the stream.
- Repro (`probes/gz.mjs`): gzip `{"a":1}`, then (a) insert `JUNKJUNK` before the 8-byte trailer, or (b) append a copy of the whole member. Node 22.23.4 `gunzipBounded` returns `{"a":1}` in both cases. In `probes/gz2.mjs`, `valid.manifest` concatenated with itself gets past gzip on Node and fails only later, at F1's TypeError. Bun 1.4.4 and Chromium 153 reject both with `INVALID_GZIP`, as does `reference.py` for `valid.manifest+valid.manifest`.
- Spec: MP-PRO-050 says the decoder "rejects trailing data and extra members", and MP-LOC-005 says the same. Snapshot identity is not affected, so the impact is transport malleability on Node. The fix is to check that the inflater consumed exactly the body, or to parse the deflate end in code.

### F4 Medium: a cached edition skips the content-policy checks that the same edition gets when transported
- `packages/protocol/src/inspect.ts:338-351` runs the policy once per transported document or asset, with the transported editions as context. Step 9 (`inspect.ts:363-376, 386-398`) adds cached editions to `records`, but it never re-runs the policy for a document that was already present. The new edition's relation to that document is never checked.
- Repro (`probes/cache.ts`): the signed manifest lists E1 (`assetHashes=[A]`, transported) and E2 (`assetHashes=[]`, cache only). Both use document D, which contains `<img data-asset=A>`. A stand-in policy enforced "used assets equal assetHashes". It mirrors the rule at `packages/core/src/content-policy.ts:17` at HEAD, but that policy itself was not run. Observed: the policy saw only `editions=[lists A]`, and the result was `verified`, `available: [E1, E2]`, `contentPolicyValidated: true`. With E2 transported instead, the result was `content-rejected: omits A omits a used asset`.
- Spec: MP-PRO-070 step 9 ("Revalidate each cached dependency against … content policy … Cache provenance alone never bypasses these contextual checks"). E2 is publisher-signed, because its hash is in the signed manifest, so this is a policy gap rather than unsigned content. The result still claims `contentPolicyValidated:true`. Codex C1 found the same defect independently (unused listed asset, rated Medium). I agree with that rating.

### F5 Low: `inspectBundle` defaults to `verified` when no content policy is passed
- `inspect.ts:55, 121, 126-128`. `contentPolicy` is optional. When it is absent, step 8 is skipped and the status is still `verified`, with only a `contentPolicyValidated:false` flag.
- Repro: `inspectBundle(signed-unsafe-html.bundle.json)` without a policy returns `verified contentPolicyValidated=false`. The document contains `<script>`. Through `validateInertHtml` it is `CONTENT_POLICY_VIOLATION disallowed-element script`.
- Spec: PROTOCOL §9, "A valid signature over prohibited HTML returns CONTENT_POLICY_VIOLATION and cannot receive the normal verified-reading state." Requiring the option, or returning a distinct status, would close this off for the reader that is not built yet.

### F6 Low: verified protocol objects cannot be saved to storage
- `packages/protocol/src/json.ts:60` builds every parsed object with `Object.create(null)`. `packages/adapters-browser/src/storage/shape.ts:117` (`isPlainObject`) requires `Object.prototype`, and so does `protocolObject` (line 146).
- Repro (`probes/save.ts`, fake-indexeddb): `saveBundle` of the records and snapshot returned by `inspectBundle(valid.bundle.json)` returns `{"kind":"invalid","invalid":{"code":"INVALID_ARGUMENT","reason":".stored.snapshot: expected protocol JSON object"}}`. After `structuredClone` it returns `ok`. The flow fails closed, but the reader's save-to-collection journey (MP-ARC-008) breaks unless every caller clones first.

### F7 Low: stores trust the caller's record hashes, first writer wins
- `packages/adapters-browser/src/storage/immutable.ts:20-26`, used by `collection.ts:142-145` and `studio.ts:417-420`. It never recomputes `recordHash`.
- Repro (`probes/poison.ts`): `saveBundle` with the corpus document's hash and different html returns `ok`, and the stored html becomes `<p>not what was signed</p>`. A later save of the genuine `valid.bundle.json` returns `conflict INVALID_PROOF record-mismatch`, so that publisher's bundle can never be saved again in this browser. Readers that rehash through `RecordCache` treat the record as unavailable rather than rendering it.
- Spec: MP-ARC-008 ("Never persist a failed untrusted import as a verified item") and MP-ARC-010 ("Immutable records deduplicate by full hash"). The exposure depends on a caller passing unverified data, for example a future import path. `commitFoundedPublisher` hashes its own input (`studio.ts:470-479`) and is not affected.

### F8 Low: `clientDataJSON` parsing differs from the reference in two places
- `webauthn.ts:82` decodes with `new TextDecoder('utf-8', { fatal: true })`. That default strips a leading BOM, and the JSON is then parsed by `parseProtocolJson`.
- Re-signed differential bundles (`probes/gen.ts`):
  - A BOM before `clientDataJSON`: TS `verified`, reference `INVALID_JSON`.
  - `"x":-0` in `clientDataJSON`: TS `INVALID_JSON`, reference `verified`.
- Amendment row 4 says the TS rule "Matches `reference.py`", which is wrong for `-0`. The TS BOM handling matches WebAuthn's "UTF-8 decode". Only the key holder can produce either input, but a reference-conforming verifier and the reader disagree on these bundles. Record the choice in an amendment and add a vector.

## Protocol differential (two-way, executed)

`probes/gen.ts` writes 76 cases: 33 bundles signed by a software key through `prepareSnapshot` and `assembleBundle`, plus the corpus and 30 mutations of it. `run.ts` (TS) and `run.py` (`reference.verify_crypto_bundle(decode_transport(...))`) score every case.

- Builder to reference: the founding bundle (json, file, URL, and URL with `&e=`), a bundle signed by a newly added key, a sparse bundle without its document, and bundles with a source included or missing are all accepted by `reference.py`, with the same unavailable counts.
- Corpus: all 13 fixtures (11 bundles, `valid.manifest`, `valid.url.txt`) give the same verdict and the same code. The exception is `valid.url.txt`, covered in the judgments below. Note that most content mutations fail at the record hash before reaching the check they target, and `M-sig-high-bit` was a no-op, so neither is cited as coverage.
- Accept/reject disagreements, with which side matches the prose:

| Case | TS | reference | Prose |
| --- | --- | --- | --- |
| Edition date `2026-02-30`, month `13` | SCHEMA_INVALID | accepted | TS (MP-PRO-013). The reference skips `format: date-time` because `rfc3339-validator` is not in `requirements.txt` |
| Leap second `23:59:60` | SCHEMA_INVALID | accepted | Ambiguous. RFC 3339 allows it, while "real date" suggests rejecting |
| Publication rev 3 with available rev 1 as `previous` | SCHEMA_INVALID | accepted | TS (§3.2) |
| Unlisted edition or publication of another publisher; unlisted edition whose `documentHash` names a publication | SCHEMA_INVALID | accepted | TS (MP-PRO-070 step 7) |
| Sparse proofs from a tree built over unsorted leaves | INVALID_PROOF | accepted | TS (MP-PRO-040). Only a nonconforming signer can produce it |
| `…/read?#p=` | INVALID_TRANSPORT | accepted | TS (MP-PRO-050) |
| URL with a trailing LF | INVALID_TRANSPORT | accepted | See below |
| BOM, or `-0`, in `clientDataJSON` | see F8 | see F8 | F8 |

## The author's list of stricter behaviors, judged

| Behavior | Judgment |
| --- | --- |
| `v` ≠ 1 gives UNSUPPORTED_VERSION | Correct (§6 and §9 call for explicit version errors). The reference says SCHEMA_INVALID. Both reject |
| Bad `p` or `e` gives INVALID_TRANSPORT | Correct (MP-PRO-050). The reference says SCHEMA_INVALID. Both reject |
| `e` checked after step 7 against the signed manifest | Correct and safer. The reference checks any manifest record before crypto. Same verdicts on every probe |
| URLs not whitespace-stripped | Matches MP-PRO-050 for a URL. Compatibility cost: the corpus's own `valid.url.txt` (ends in LF) is rejected and passes once trimmed, and the tests `trimEnd()` it. CLI and paste callers must trim |
| Impossible dates rejected | Correct. The gap is in the reference (see table) |
| Publication revision chain enforced when the prior record is present | Correct (§3.2) |
| Unique credential IDs, unchanged retained keys | Not a difference. `reference.py:539-555` enforces both |
| Sparse proof indices strictly increase | Correct for every tree built per MP-PRO-040. Rejects only nonconforming signers |
| `snapshot.publisherHash` equals the authority body's | Redundant. The reference reaches INVALID_HASH for the same inputs. No compatibility effect |
| Every edition and publication belongs to the snapshot's publisher | Correct (step 7). Stricter than the reference |
| Available reference has the right kind | Correct (step 7). The reference checks only listed editions with complete dependencies |
| Source counts as a rendering dependency | Not a difference (`reference.py:666`). Arguable against prose, since a source is not rendered, but both sides agree |

## Areas checked and found sound

- Unsigned content cannot reach `verified`. Substituted or tampered records, swapped indices, proofs with extra or missing siblings, a reused authority proof as the snapshot proof, a truncated or extended chain, reordered or duplicate approvals, records dropped from a sparse bundle, and cache entries with the wrong hash or kind are all rejected or marked unavailable (76-case differential, `probes/cache.ts`).
- Merkle construction (`merkle.ts`) agrees with RFC 9162 and with `reference.py` on every builder bundle.
- Authority chain (`authority.ts`): epoch zero, key addition, signing by the new key, and truncation behave the same as the reference.
- Bounded work:
  - A 521,844-byte gzip of 512 MiB is rejected at 1 MiB, with 3 to 5 MiB RSS growth in Bun and Node and 8 ms in Chromium. Chromium emits 64 KiB chunks.
  - 1 MB JSON strings parse in at most 46 ms in Bun and 3 ms in Node.
  - JSON depth is capped at 32. Counts are capped by schema before any crypto runs.
- `validateInertHtml`, checked in Chromium 153:
  - 108 hand cases covering entities, case, CDATA, svg, math and template, `\` and whitespace schemes, credentials, `%`-encoded hosts, C1 controls and repair cases.
  - Two random token fuzz runs of 200,000 and 300,000 documents, with 10,858 and 11,251 accepted.
  - Every accepted tree equals `DOMParser`'s tree exactly, re-serializes to the same tree, and yields only https, http, mailto, `#zine-` and `manifest-edition:` targets through the platform URL parser.
  - The corpus's valid document is accepted and its unsafe one is rejected.
  - Chromium's `innerHTML` fast path decodes `href="…?&notit;"` to `¬it;`, while `DOMParser` and parse5 keep it literal. That is a Chromium quirk and does not affect a renderer that builds DOM with `createElement`.
- `compileMarkdown`: 120,000 random documents and 44 edge cases produced no throws, and every `ok` output passed the validator. Raw HTML, unsafe links, more than 3 assets, depth, `ol start` 0 and C0 characters all produce diagnostics.
- Storage atomicity: no `transact` body awaits anything other than an IndexedDB request. Checked bodies: `studio.ts` founding, save, preparation and publication; `collection.ts` save, remove and preferences; the `createV1` migrations. Hashing runs before the transaction (`studio.ts:174`).
- Chromium 153 behavior when the rule is broken:
  - awaiting `crypto.subtle` (digest, sign) inside a body happened to keep the transaction alive;
  - awaiting `setTimeout(0)` committed the first write only, with keys `[1]` on disk and the call returning `INTERNAL_ERROR committed before abort`;
  - fake-indexeddb behaves the same for `setTimeout`.

  This is a partial write that is reported as a failure. No caller currently triggers it.
- fake-indexeddb versus Chromium, the named difference: the same body awaiting `crypto.subtle.digest` of 16 MiB, or an ECDSA sign, commits early on fake-indexeddb (`[1]`, `committed before abort`). Chromium 153 kept the transaction alive for both. A test suite on fake-indexeddb is therefore stricter here than Chromium, and WebKit is unknown.
- Two tabs (two connections) founding the same publisher at once: one gets `created:true`, the other `created:false`, and one project exists.
- An upgrade in another tab makes the older connection return `closed`. A newer on-disk schema gives `newer-schema 1/2`. A blocked upgrade returns `blocked`, and the later upgrade is aborted with version 1 unchanged (Chromium 153).
- `setup.ts`: the passkey is created before the commit. If the commit fails (for example `closed` after another tab upgrades), `founded` is dropped and a retry creates a second credential. MP-PRO-030 permits a lingering credential, and the UI message ("none was created") is accurate.
- Authority forks and retirement (`probes/gen.ts`, `forks.json`). TS and the reference agree on all six cases:
  - a retired chain signed by the current key is accepted, and signed by the retired key is INVALID_AUTHORITY;
  - a historical chain signed by the old key is accepted;
  - a competing epoch-1 branch signed by its new key is accepted, and signed by a key outside it is INVALID_AUTHORITY;
  - a retired key re-forking from epoch 1 is accepted.

  That last case is allowed under MP-PRO-031, and flagging it as a conflict is local state (BRANCH_CONFLICT), outside inspect.
- JSON nesting: `'['.repeat(100000)` and `'{"a":'.repeat(50000)` give `rejected SIZE_LIMIT` in Bun and Node, with no RangeError.
- Compiler depth edge: nested blockquotes from 26 to 33 deep, holding emphasis, strong, code, fences or links, and lists from 13 to 17 deep, give `ok` or the `limit-exceeded` diagnostic. None throws.
- PR discussion: `gh pr list --state all` returns no PRs.

## Codex items (`codex-protocol-conformance.md`), validated by reading the code at f0ef663

- **C1** equals F4 (confirmed by my own run).
- **C2** (Medium): the pixel total at `inspect.ts:199` sums transported assets only. Cached assets resolved at `:363-376` are never counted, so the 12-million-pixel bound in §7 can be exceeded. This matches code I read. I had not raised it.
- **C4** (Medium): in `inspect.ts:404-410`, a cached predecessor that fails `recordProblem` only adds `CONTINUITY_UNVERIFIED`. The edition stays in `available`, while the same pair transported is rejected (`:268-277`). Confirmed by reading.
- **C5** (Medium): `prepareSnapshot` and `encodeBundleFile` never check the 1 MiB decoded bound (`snapshot.ts:47-75`, `codec.ts:129-147`). `encodeBundleUrl` checks compressed size only. Confirmed by reading.
- **C3** (deadline only between steps, not inside awaited callbacks) and **C7** (`pointer('/records', `${i}/record`)` escapes the `/`, at `inspect.ts:196`) are confirmed by reading.
- **C6** and **C9** are plausible from the code but not re-run.
- **C8** concerns `apps/web/src/surfaces.ts`, which is outside this review's scope.

## Not checked

- WebKit, Safari and Firefox were not tested: there was no binary for them, so their transaction lifetime, DecompressionStream trailing-data handling and `toHex` support are unknown.
- IndexedDB durability defaults and power loss.
- Real passkeys.
- The raster validator and the reader renderer, which are not built.
- DraftShare and `/draft`, which are not built (F2 assumes MP-DRF-005 as written).
- The `packages/core` code added after f0ef663, beyond noting that its `inertContentPolicy` is subject to F4.
