# Wave 2 conformance review (interim, Claude)

Scope: the five items of `codex-wave2-conformance-brief.md`, plus the reader verification Worker (item 6) and the storage hash checks (item 7). This stands in for Codex while its usage limit is reached. It is not a Codex run.

Revision: started at `979d958` on `main`. `main` moved to `d6ff4d8` during the review. `git diff 979d958 d6ff4d8` touches none of the reviewed sources (`packages/protocol/src`, `packages/content/src`, `packages/reader/src`, `packages/adapters-browser/src`, `packages/editor/src/markdown`, `packages/editor/src/state`, `apps/web/src/reader`, `apps/web/src/studio/compile*.ts`), so every result below holds at both commits.

Machine: Apple M4 Max, Bun 1.4.4, HeadlessChrome 153.0.8010.12. Other workers were active throughout, with load averages of 6 to 7. Each timing comes from one fresh child process per sample. These timings are for comparison on this machine, not device p95.

Probes live in `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/w2/`. No file in the repository other than this report was changed.

Verdict: **changes required.** No high-severity issue. There are three medium findings:

- The pre-scan admits inputs of 100 KB that take 17 to 30+ seconds to compile.
- The editor's markdown-it pass is quadratic and runs on the page thread.
- The pre-scan refuses documents that compile cleanly.

## Findings

### 1. Medium: inputs of 100 KB pass the pre-scan and then take far longer than 10 s to compile

`packages/content/src/markdown/budget.ts` bounds only emphasis delimiter walks, lazy lines, nesting and a node lower bound. micromark has other quadratic paths that it does not model: unmatched link closers, link openers mixed with emphasis closers, the rule of three, strikethrough tildes in the extension pass, setext runs and code spans. Clause: PROTOCOL.md section 7, a 10-second ceiling per bundle with long operations run in a Worker. Brief item 4 asks whether any input under 1 MiB takes longer than 10 s after the pre-scan. **Yes, many.**

`compileMarkdown(s, [])`, one process per row ("passed" means `checkSourceBudget` returned null):

| Input `s` | UTF-8 bytes | Pre-scan | Compile | Result |
| --- | ---: | --- | ---: | --- |
| `'a]'.repeat(50000)` | 100,000 | passed | 27,896 ms | **ok** |
| `'a_ '.repeat(33333)` | 99,999 | passed | 26,887 ms | **ok** |
| `'[ (]('.repeat(20000)` | 100,000 | passed | 18,731 ms | **ok** |
| `'a**b c* '.repeat(12500)` | 100,000 | passed | 16,892 ms | **ok** |
| `'a\n=\n'.repeat(25000)` | 100,000 | passed | 17,180 ms | limit-exceeded |
| `'~a'.repeat(50000)` | 100,000 | passed | killed at 30 s | none |
| `'[ a_'.repeat(25000)` | 100,000 | passed | killed at 30 s | none |
| backtick runs of lengths 1, 2, 3 and so on, one paragraph | 1,040,402 | passed | 24,309 ms | limit-exceeded |
| `'[a](b'` repeated to 1 MB | 1,040,000 | passed | 20,709 ms | limit-exceeded |
| `'[a](<b'` repeated to 1 MB | 1,039,998 | passed | 15,445 ms | limit-exceeded |

At smaller sizes the cost grows about fourfold each time the input doubles:

| Unit | 10 KB | 20 KB | 40 KB |
| --- | ---: | ---: | ---: |
| `a]` | 149 ms | 581 ms | 2,584 ms |
| `[ a_` | 131 ms | 471 ms | 1,805 ms |
| `~a` | 130 ms | 399 ms | 1,714 ms (returns `unsupported-syntax`) |
| `a**b c* ` | 100 ms | 291 ms | 1,074 ms |

On this machine the 10 s line falls at about 70 to 100 KB. `[a]: <b> "` repeated to 1 MB measured 10,392 ms and then 10,323 ms when rerun alone. That is borderline, so it is not counted.

What happens:

- **Studio:** `apps/web/src/studio/compile.ts` stops the Worker at 10 s, so the page stays responsive. The draft gets `timed-out` instead of HTML or a diagnostic. The first four rows are drafts the compiler accepts, yet they can never be previewed or published in Studio. `~a` repeated is ordinary prose that uses `~` to mean "about".
- **Bun hosts:** `compileInProcess` (`packages/core/src/in-process.ts:9`) has no interrupt at all in CLI and Bun hosts.

### 2. Medium: Studio's markdown-it pass is quadratic and runs on the page thread

Item 5, literally: no path runs `compileMarkdown` on the page thread. Its only browser caller is `apps/web/src/studio/compile-worker.ts`, and `packages/core` reaches it only through the injected `Compile`.

The editor does parse Markdown on the page thread:

- `findUnsupportedSyntax`, in the `Session` constructor (`packages/editor/src/state/session.ts:52`), when Write mode is requested (`:96`), and during confirming edits (`:79`).
- `parseMarkdown`, in `RichEditor.svelte:42`, which runs that same analysis again through `protectFootnoteDefinitions`.

The analysis has two quadratic loops:

- `add()` at `packages/editor/src/markdown/unsupported.ts:89` scans every earlier finding (`found.some`).
- `codeSpans()` at `:48` runs `runs.slice(i + 1).find` and then `runs.indexOf`.

Measured with `findUnsupportedSyntax(s)` in Bun:

| `s` | 80 KB | 300 KB | 1 MB |
| --- | ---: | ---: | ---: |
| `'<b>x '` repeated | 306 ms | 3,930 ms | 52,451 ms |
| `` 'e`' `` repeated | 232 ms | 3,605 ms | 28,812 ms |
| `'[^a] '` repeated | 368 ms | 4,870 ms | killed at 90 s |

`parseMarkdown` at 300 KB takes 3,952 ms for `<b>x ` and 3,431 ms for `` e` ``.

Studio accepts drafts up to the 1 MiB source limit (`workspace.ts:118`). Opening such a draft, or switching it to Write, freezes the Studio tab for the times above. Today a draft reaches this path through paste or typing; `decodeDraftShare` has no caller yet, so a draft link cannot deliver one. This code dates from commit `974ea34`, before this wave. It is reported here because item 5 asks about page-thread parsing. Clause: PROTOCOL.md section 7 ("Long operations run in a worker with cancellation").

### 3. Medium: the pre-scan refuses documents the compiler accepts within the published limits

Brief item 4: "never refuses a document the compiler would accept". `budget.ts:32-33` also claims the pre-scan "does not report nesting that is not there".

Each row below is refused by `checkSourceBudget` and then compiled by `compileUnbounded`:

| Input | Bytes | Pre-scan says | Compiler alone |
| --- | ---: | --- | --- |
| `'['.repeat(33) + 'a' + ']'.repeat(33)` | 67 | "Brackets are nested more than 32 levels deep." | ok, 5 ms (literal text) |
| `'Interval ' + '['.repeat(40) + '0, 1' + ']'.repeat(40) + ' closed.'` | 101 | same | ok, 1 ms |
| `'[' + '['.repeat(33) + 'a' + ']'.repeat(33) + '](https://example.com)'` | 90 | same | ok, 2 ms |
| `'> a\n' + 'b\n'.repeat(2001)` | 4,006 | too many lazy lines | ok, 87 ms |
| `'- a\n' + 'b\n'.repeat(2001)` | 4,006 | same | ok, 76 ms |
| `'_a '.repeat(1500) + 'b' + ' a*'.repeat(1500)` | 9,001 | too many unmatched markers | ok, 262 ms |

- **Bracket rows (a logic bug):** `scanInline` (`budget.ts:300-314`) counts every `[`/`]` pair as nesting. Brackets that form no link are literal text and add no element depth.
- **Lazy-line and marker rows (deliberate):** these are cost bounds at about 100 ms (`budget.ts:16, :24`), far below the 10 s ceiling, and the tests accept them ("refused for parse cost alone"). The spec has no such limit, so either an amendment is needed or the bounds should be raised to what the ceiling allows.

### 4. Low: residual of content finding 5, where control characters written as numeric references are silently rewritten

TAB, LF and CR references in link destinations are now refused (`compile.ts:219-221`). Other C0 controls, DEL, NUL, C1 controls, surrogates and noncharacters written as numeric character references are not refused. micromark has already replaced them with U+FFFD before the check runs, so they compile without a diagnostic.

- `[x](https://example.com/a&#x7F;b)` gives `<a href="https://example.com/a%EF%BF%BDb">`.
- `&#x01;`, `&#0;` and `&#x9F;`, inside or outside `<>` and in reference definitions, give the same result.

The output is inert, but the published URL is not what the author wrote, and the author gets no decision. Clause: MP-CNT-004 ("Reject embedded C0 controls, DEL") and MP-CNT-002, where diagnostics come before preparation.

### 5. Low: the `mailto:` grammar is looser than RFC 6068 in three places

`packages/content/src/policy.ts:156-159`. RFC 6068 section 2 says `/ ? # [ ]` and at least `& ; =` "MUST be percent-encoded" in an addr-spec. It also requires `hfield = hfname "=" hfvalue` with `qchar` only, and `/` and `?` are not qchar. `checkLink` accepts all of these:

- `mailto:a&b@example.com`, `mailto:a/b@example.com`, `mailto:a=b@example.com` and `mailto:x&cc=victim@attacker.example` (literal `& / =` in the local part)
- `mailto:x@y.z?nonsense` (an hfield without `=`)
- `mailto:x@y.z?a/b?c=d` (`/` and `?` in hfields)

All of these return `{ ok: true, kind: 'mailto' }`. These are not executable links. A mail client that splits on `&` before `?` could read an extra header, though. These are differences where the policy is stricter than RFC 6068, not defects: it refuses `mailto:?to=a@b.c`, domain literals such as `mailto:user@[127.0.0.1]`, and quoted local parts that are not percent-encoded.

### 6. Low: 132 accepted host code points are not already IDNA-mapped, despite the stated invariant

`policy.ts:161-165` says that a non-ASCII label "must already be in the form IDNA maps it to". Across a sweep of every code point in the form `https://x<cp>.test/`, 132 accepted code points are remapped by the URL parser. Examples:

- U+1C82 `ᲂ` becomes Cyrillic `о`, and U+1C83 becomes `с`.
- U+0345 becomes `ι`.
- Cherokee small letters U+13F8 to U+13FD become capitals.
- U+1F80 to U+1FA7 gain an `ι`.

Bun and Chromium map them identically (item 3 below), so there is no cross-runtime divergence. The link inspector shows a host that differs from the one navigated to. Clause: the policy's own invariant and MP-CNT-004 "as the policy assumed". `isPlainUnicode` would need a UTS 46 mapping-stability check, for example `domainToUnicode(domainToASCII(label)) === label`.

## Areas checked and found sound

1. **Draft codec (item 1).**
   - The fixture URL, the fixture file and the Studio `/import` form decode, and the digest equals `pVguO1rf…UWo`.
   - 38 transport and schema probes agree with `check_contract_edges.decode_draft` on accept or reject. These cover repeat/unknown/padded/empty `d`, `?`, a trailing `/`, an upper-case host, a port, `&`, `D=`, newline, space, tab, the `/read` surface, signed URL and file as a draft, pretty JSON, draft=false/1, kind=bundle, publisherId, 160/161 astral titles, truncated/trailing/concatenated gzip, FNAME, mtime, over 1 MiB, non-canonical Base64 bits and NUL.
   - The contract states no error codes, so the code differences (reference `SCHEMA_INVALID`, TS `INVALID_TRANSPORT`) are listed differences only.
   - The draft file and the draft link rewritten to `/read#p=` are rejected by `inspectBundle` with `SCHEMA_INVALID /kind`. A bundle never decodes as a draft.
   - Inputs where TS is stricter than the reference: `2026-02-30`, second `60` and Arabic-Indic digits in `createdAt`. The reference accepts them only because the venv has no RFC 3339 format checker and Python `\d` matches Unicode digits. The asset hash mismatch, byteLength mismatch and duplicate asset are outside the reference's stated scope.
   - Note: `decodeDraftShare` runs no raster checks (MP-DRF-004 "same … raster … limits"), and it has no caller yet. Its future caller must apply them.
2. **Authority transitions (item 2).**
   - TS-built chains verify in `reference.verify_crypto_bundle`: add, retire, adding seven keys at once to reach eight active, retire-and-add in one step with the authorizer retiring itself, re-adding a retired key, and a walk to epoch 32 (33 certificates).
   - Beginning epoch 33, adding a ninth key, an inactive authorizer and retiring the last key are each refused before any proof request.
   - A snapshot by a retired key is rejected by TS and the reference ("Snapshot signer is not active"). An older history still verifies the key it retired.
   - `publish.ts:179` re-inspects before commit.
   - Not checkable: no core or app code calls begin/complete yet, so the §4.2 "pointer advances only after a storage transaction" step does not exist.
3. **Link policy (item 3).**
   - Content findings 2 and 3 now match: all FIXED rows pass, and `links-chromium.test.ts` passes in Chromium 153.
   - Finding 4 matches: raw HTML inside alt text and reference images gets `raw-html` at the right range.
   - Finding 5 matches except for finding 4 above.
   - Sweep: every code point from U+0080 to U+10FFFF in four host positions, 4.4M hrefs, 568k of them accepted. The checkLink verdict and the `new URL().href` of each accepted href are identical in Bun and Chromium.
   - A second sweep of 38,088 two- and three-code-point mixes (bidi, CONTEXTJ/O, deviation characters, combining marks, digits) also gave 0 differences.
4. **Reader Worker (item 6).**
   - The page renders only `content.document()` and `content.asset()` from the policy memory (`page/edition.ts:91`, `mount.ts:104`). `content-rejected` shows nothing.
   - A late result cannot overwrite a newer `open()`: there is a generation guard plus an abort.
   - The ceiling timer starts before the Worker is created, and termination is the interrupt. The real-Worker spin test passes.
   - Without a Worker the result is `PROCESSING_LIMIT`, never a page-thread fallback; apps/web always passes `createWorker`.
   - Only plain data crosses the boundary: `assertPlain` covers it, and errors cross as fields.
   - Cached values are copied, re-parsed and rehashed inside the Worker (`inspect.ts:471`). The page has nothing it should recheck.
5. **Storage (item 7).**
   - `verifyHashes` recomputes record, authority and snapshot hashes before `saveBundle` and `commitPublication` open their transactions. A forged snapshot gives `INVALID_ARGUMENT … does not have that hash`, and forged records are refused by tests.
   - `commitFoundedPublisher` hashes the founded records itself.
   - Every await inside a transaction body is a `Tx` IndexedDB request; `database.ts:4-47` wraps only `IDBRequest`. No transaction body calls crypto.
6. **The page-thread publishing compiler (item 5):** none. See finding 2 for the editor parse.

## Could not check

- The real-browser Studio and reader journeys, since `tests/e2e/journey.ts` needs a built app server. Worker behaviour in Chromium was checked only through unit tests and the CDP sweeps.
- Timings on a mobile device.
- Draft preview and import flows (MP-DRF-005 and 006), which are not wired yet.
- Studio's `bundle.inspect` (`packages/core/src/bundles.ts:138`) runs `inspectBundle` wherever the author service runs. If that is the page thread, a hostile bundle given through the SDK is not interruptible. I did not trace this; it is outside the seven items.
