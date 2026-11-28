# Editor conformance review

Goal: independently check the editor's Markdown round trips, real edits, Preview, paste/import, parse cost, and history against the owner's specification and publishing compiler.

**Verdict: changes required.** Nine findings are reproduced: seven medium and two low. The existing tests pass, but do not cover the observed definition loss, changed list structure, production conversion gaps, long page-thread stalls, and selection-restoration failures. No source files were edited or release gates closed.

## Revision and execution evidence

- Reviewed commit `388b453a9bae32121c4874d07f1ac32c9e644010`, as requested for `task/editor2`; tree `11e96615a8403361ac2c87302e0d12d7dc4c81ce`.
- Snapshot created with `git archive 388b453 | tar -x -C /private/tmp/manifest-editor-conformance.dUSJBM`. A final comparison of all 564 tracked file blobs found no byte differences from the commit.
- Contracts read: `spec/README.md`, the relevant PRD chapters, `spec/CONTENT.md`, `spec/PRODUCT.md`, `spec/policy.json`, `spec/operations.json`, the referenced requirement definitions and MP-T017/018/019/020 dependencies, and the snapshot's `factory/amendments.md`. No amendment changes the reviewed content/history requirements.
- The brief and `factory/reviews/claude-wave2.md` were read from the owner's working checkout. They are not both present in the archived revision. The latter supplied benchmark input recipes, not evidence about this older snapshot.
- Reviewer runtime metadata identifies model `gpt-6-astra`, provider `openai`, originator `codex-tui`, thread `01a200aa-5379-7692-86a0-08dd76b3d582`. Three inherited-model child runs reviewed round trips/edits, Preview/paste, and history. The inference endpoint URL is not exposed by this runtime; no URL or model identifier was inferred from a routing label.
- Machine: Apple M4 Max, 16 logical CPUs, macOS/Darwin 27.0.0 arm64, Bun 1.4.4. Browser: HeadlessChrome 153.0.8010.12, V8 15.3.76.4. Review date: 2026-11-21 local time.
- Dependency installation succeeded with `BUN_INSTALL_CACHE_DIR=/private/tmp/manifest-editor-bun-cache bun install`, installing 239 packages. The first attempts encountered a protected cache and sandbox network restriction; the authorized install then completed. No dependency or lockfile changed.

All file/line references below refer to the reviewed commit, not a later working-tree revision. Probe files and raw results remain under the snapshot's `.audit/` directory. The appendices include the exact failing sources and outputs so this report remains useful without that temporary directory.

## Coverage of the six requested items

| Brief item | Result |
| --- | --- |
| 1. Round trip | F1/F2 fail the invariant. Existing 79 fixtures, 800 generated sources, and 800 generated model documents pass their tests; extended comparisons expose the failures. |
| 2. Real edits | F1/F2 also change untouched content when only a separate final paragraph is edited. |
| 3. Preview | Compiler-output text remains inert. The comparison table records every observed renderer difference and its contract assessment. |
| 4. Paste/import | F3/F4/F5. Real production converters are absent; actual fallback paste and Markdown import were exercised. |
| 5. Cost | F6. All requested sizes and pathological input families were measured on Chromium's page thread. |
| 6. History | Content history works in the tested format/paste/mode sequence; F7/F8/F9 fail selection restoration. Restart history is verified at the session boundary. |

## Findings

### F1. Medium: footnote definitions disappear after an unrelated rich edit

Locations: `packages/editor/src/markdown/parse.ts:291`, `:310`, `:340`.

The compiler identifies a footnote definition as unsupported, but the editor handles its CommonMark `definition` node before preserving unsupported ranges. `isLiteral` excludes definitions; when no other literal block remains, the parser drops the definition.

Input `"[^a]: note"` produces this compiler finding:

```json
{"code":"unsupported-syntax","construct":"footnote","message":"Footnotes are not part of manifest-markdown/1.","action":"keep-as-literal","range":{"start":{"line":1,"column":1,"offset":0},"end":{"line":1,"column":11,"offset":10}}}
```

`serializeMarkdown(parseMarkdown(source))` returns `""`, which compiles successfully to HTML `""`. For the real-edit input `"[^a]: note\n\nEditing"`, inserting `!` only at the end of the editable final paragraph produces `"Editing!\n"` and HTML `<p>Editing!</p>`. The untouched definition and its blocking finding disappear.

Write mode has a general unsupported-syntax confirmation, but that confirmation neither explicitly chooses deletion nor calls `keepAsLiteral`. The rich model loses this block and the next edit writes that loss into source.

Clauses: MP-CNT-002, MP-EDT-002, MP-EDT-003; brief items 1 and 2. The root reviewer independently reproduced the minimal case. Appendix A includes all observed variants and both outcomes.

### F2. Medium: retained indented definitions change untouched list boundaries

Locations: `packages/editor/src/markdown/parse.ts:310` through the boundary-merging logic at `:325`, and source retention at `:339`; `packages/editor/src/markdown/serialize.ts:125`, `:135`.

Exact input:

```json
"+  a\n\n  [r]: https://example.com\n\n  *a*_b_"
```

Original compiler HTML:

```html
<ul><li>a</li></ul><p><em>a</em><em>b</em></p>
```

Serialized source and its compiler HTML:

```json
"- a\n\n  [r]: https://example.com\n\n  *a*_b_\n"
```

```html
<ul><li><p>a</p><p><em>a</em><em>b</em></p></li></ul>
```

Normalization reduces the list item's indentation from three columns to two. The definition stays at two spaces because another block must remain literal, yet definitions are excluded from the adjacent-literal protection. The formerly separate paragraph becomes part of the list. The heading variant changes a heading's parent; an unindented final paragraph still changes list tightness.

Appending `"\n\nEditing"` and inserting only `!` in that paragraph reproduces the same untouched-block change. The expected suffix `<p>Editing!</p>` appears, but the preceding list and paragraph also change.

Clauses: MP-CNT-001, MP-EDT-002, MP-EDT-003; brief items 1 and 2. The root reviewer independently reproduced the minimal case. Appendix A contains every distinct failing source/output record, including the original larger generated cases.

### F3. Medium: production HTML paste silently flattens content without a conversion summary

Locations: `packages/editor/src/rich/plugins.ts:118`, `apps/web/src/studio/Studio.svelte:56`, `packages/content/src/index.ts:1`; declared service at `packages/editor/src/services.ts:122`.

At this revision, `packages/content` neither implements nor exports `htmlToMarkdown` or `keepAsLiteral`. Studio passes no `conversions` service. The implementation in `packages/editor/harness/fakes.ts:157` is explicitly a fake. Actual Studio wiring therefore selects ProseMirror's fallback paste path, whose post-parse cleanup can report unsafe links and nonlocal images but cannot report structures already discarded by parsing.

Input:

```html
<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>one</td><td><b>two</b></td></tr></tbody></table>
```

Observed Markdown is `"ABone**two**\n"`; compiler HTML is `<p>ABone<strong>two</strong></p>`. Cell boundaries disappear and no summary callback occurs. A script/style input becomes `"AB\n"` with no summary, although the script does not execute and the stylesheet does not load. Forms and embeds also lose structure without a summary. Appendix B records all 13 complete HTML inputs and outputs.

Clauses: MP-CNT-002 requires a visible summary and prohibits silent destructive conversion; MP-EDT-006 requires an understandable conversion result. The requested real converter path cannot be certified until its implementation and production injection exist.

### F4. Medium: the required keep-as-literal action is absent in Studio

Locations: `packages/editor/src/components/Workspace.svelte:292`, `:388`, `:423`; `apps/web/src/studio/Studio.svelte:56`; `packages/content/src/index.ts:1`.

Input `"$$ math $$\n"` produces `unsupported-syntax`, construct `math`, action `keep-as-literal`, range `[0,10)`. Input `"x <!-- comment --> y\n"` produces `raw-html`, action `keep-as-literal`, range `[2,18)`. Markdown import preserves both source strings and reports the findings.

Workspace supplies its keep-as-literal callback only when `conversions` exists. Production Studio omits it, so no action can perform the required escaping. The observed result remains the unchanged source and blocking diagnostic. Manual source correction is available, but does not satisfy the explicit action requirement.

Clause: MP-CNT-002. This is a missing integration, not a failed execution of the harness fake.

### F5. Low: pasted remote and data image references survive the discard step

Locations: `packages/editor/src/rich/plugins.ts:67`, `packages/editor/src/markdown/schema.ts:110`.

Input:

```html
<p>Before<img src="http://127.0.0.1:4592/remote.png" alt="remote" onerror="window.pasteExecuted=1">After</p>
```

Observed Markdown is `"Before![remote](http://127.0.0.1:4592/remote.png)After\n"`. The summary is `{ "dropped": [], "remoteImages": 1 }`. Compilation returns `unresolved-media`, action `import-local-media`, range `[6,49)`, and no HTML. A data-SVG image behaves the same way; its complete output appears in Appendix B.

Clause: MP-CNT-002 explicitly says remote media is discarded during HTML paste. Retaining unresolved placeholders needs an explicit amendment if it is the intended behavior. This review found no fetch or execution from these references; the event attribute disappears and the compiler blocks publication.

### F6. Medium: parsing blocks the page thread for seconds to more than one minute

Locations: `packages/editor/src/markdown/parse.ts:253`, `:296`, `:221`; `packages/editor/src/markdown/unsupported.ts:53`; mounted caller `packages/editor/src/components/RichEditor.svelte:45`; synchronous session scan `packages/editor/src/state/session.ts:52`.

`parseMarkdown` invokes whole-source compiler diagnostics and mdast parsing, then checks converted blocks with additional parsing and compilation. These calls are synchronous. Session initialization also compiles through `findUnsupportedSyntax`. A worker used by the host's separate Preview service does not move these editor calls off the page thread.

The timings and exact input recipes below establish the stall. For completed runs, a zero-delay timer scheduled before parsing never ran inside the call; its measured delay tracked parse time. One 100 KB input had not returned after 60 seconds, at which point the test closed that browser process.

Clauses: `spec/PROTOCOL.md` section 7 requires long operations in a cancellable worker and early rejection where limits are known. `spec/QA-FACTORY.md` requires editor input p95 below 100 ms desktop/200 ms mobile; `spec/policy.json` records those budgets. These measurements are synchronous parse costs and timer stalls, not device p95 certification. The brief specifically asks to report calls above 200 ms.

Measurements use a minified browser bundle of the unchanged parser on a minimal Chromium page. Each sample starts a fresh browser, loads the bundle, parses two small warmup paragraphs, then times `parseMarkdown(source)` with `performance.now()`. Bundle loading, browser startup, and input construction are outside the timed call. Returned node counts/text lengths are consumed. All 28 completed calls returned a document without throwing; one call exceeded the 60,000 ms test timeout.

Ordinary prose has five samples per size. These are medians and ranges on this machine, not p95 or end-to-end input-response measurements.

| Ordinary prose size | Median parse ms | Range ms | Returned top-level blocks | Above 200 ms? |
| --- | ---: | ---: | ---: | --- |
| 10,000 bytes | 16.4 | 16.2 to 17.8 | 50 | No |
| 100,000 bytes | 84.4 | 82.7 to 84.9 | 498 | No |
| 1,048,576 bytes | 613.5 | 609.4 to 616.4 | 5,217 | Yes |

Every following input has exactly 100,000 ASCII bytes. Each has one fresh-browser sample. These one-shot observations locate severe stalls; they are not stable percentile estimates. `fit(unit)` repeats and truncates to 100,000 bytes.

| Input recipe from wave-2 findings 1/2 | Parse ms | Above 200 ms? |
| --- | ---: | --- |
| `fit('a]')` | 9,634.4 | Yes |
| `fit('a_ ')` | 22,479.1 | Yes |
| `fit('[ (](')` | >60,000; closed at timeout | Yes |
| `fit('a**b c* ')` | 22,831.9 | Yes |
| `fit('a\n=\n')` | 28,640.0 | Yes |
| `fit('~a')` | 16,800.6 | Yes |
| `fit('[ a_')` | 21,440.5 | Yes |
| Increasing backtick runs, recipe below | 3,630.3 | Yes |
| `fit('[a](b')` | 42,384.9 | Yes |
| `fit('[a](<b')` | 20,709.5 | Yes |
| `fit('[a]: <b> "')` | 1,814.0 | Yes |
| `fit('<b>x ')` | 163.8 | No |
| ``fit("e`")`` | 300.0 | Yes |
| `fit('[^a] ')` | 28,167.9 | Yes |

Exact construction:

````js
const fit = (unit, bytes = 100000) =>
  unit.repeat(Math.ceil(bytes / unit.length)).slice(0, bytes);
const prose = 'A quiet morning at the small press. We folded paper and read the stories aloud. Each page held an ordinary paragraph about the town and its people. The reader could pause here and begin another page.\n\n';
// Ordinary documents are fit(prose, 10000), fit(prose, 100000), fit(prose, 1048576).
let ticks = '';
for (let n = 1; ticks.length < 100000; n++) ticks += '`'.repeat(n) + 'a ';
const growingBackticks = ticks.slice(0, 100000);
````

The 1 MiB source is allowed through the draft text boundary in `packages/core/src/params.ts:108`, but exceeds the separate 262,144-byte published-document limit in `spec/policy.json`. It is included because the brief asks for it; returning an editor document does not imply publication eligibility. The other resource bounds are 20,000 document nodes, depth 32, and a 10,000 ms bundle-processing ceiling. They do not stop the synchronous editor parse measured here.

A separate, untimed-for-comparison CPU profile of 30,000 bytes of `a]` showed 775 samples in `tokenizePotentialGfmFootnoteCall`, the dominant sampled function. It comes from the GFM extension scan used by `detectExcludedSyntax`, not browser layout or network activity. The code also performs additional block-faithfulness parses/compiles. That profile supports the cause of the unmatched-closer stall; it does not identify every other case's hottest function.

Other review workers ran concurrently on this 16-core machine. Observed load averages were approximately 4.2 to 6.6. No other user's processes were stopped. No profiler ran during the reported ordinary-prose timings. The profile overlapped part of the later pathological sweep, so the one-shot table should not be used for close speed comparisons. The large timer stalls and returned documents establish that the work occurred synchronously; there is no claim of a device-wide performance certification.


### F7. Medium: cross-mode undo restores the wrong selection around decoded or normalized source

Locations: `packages/editor/src/markdown/parse.ts:183`, `:95`; `packages/editor/src/markdown/caret.ts:11`, `:25`.

The parser measures some source spans by decoded text length. Code mapping searches for a normalized multiline value as one contiguous source substring. Entities, escapes, indentation, and CRLF normalization invalidate those assumptions; the mapper then collapses non-exact spans to endpoints.

Each browser case selects `beta` in Markdown source, performs the edit, switches to Write, and undoes:

| Initial source, JSON escaped | Edit | Expected restored selection | Observed restored content and selection |
| --- | --- | --- | --- |
| `"alpha &amp; beta gamma\n"` | Cmd+B | `beta`, paragraph text offsets 8–12 | `<p>alpha &amp; beta gamma</p>`; caret collapses at offset 18, the paragraph end. |
| `"alpha \\* beta gamma\n"` | Replace `beta` with `delta` | `beta`, offsets 8–12 | `<p>alpha * beta gamma</p>`; entire paragraph selected, offsets 0–18. |
| `"    alpha\n    beta gamma\n"` | Replace `beta` with `delta` | `beta`, code text offsets 6–10 | `<pre><code>alpha\nbeta gamma</code></pre>`; caret collapses at code offset 16. |

The table records editor DOM, which does not include the compiler's terminal code LF. Source content restores correctly. A separate mapping probe for `"```\r\nalpha\r\nbeta gamma\r\n```\r\n"` expects ProseMirror positions `[7,11]` and gets `[17,17]`; that case was checked at the mapping-function boundary.

Clause: MP-EDT-005 requires restored content and selection through mode transitions.

### F8. Medium: undo restores a deleted block but loses its node selection

Locations: `packages/editor/src/state/history.ts:4`; `packages/editor/src/components/RichEditor.svelte:51`, `:56`.

Start with `"one\n\n---\n\ntwo\n"`. In Write, click the thematic break, press Backspace, then Cmd+Z. Chromium first confirms an actual selected `<hr>` through `ProseMirror-selectednode`. Undo restores `<p>one</p><hr contenteditable="false"><p>two</p>`, but the break is unselected and the caret is after `one` at offset 3. Expected: the restored break remains selected.

History stores only anchor/head positions, and `stateFor` always constructs `TextSelection.between`. It cannot reconstruct `NodeSelection`. The next Backspace would act on the preceding paragraph instead of the selected break.

Clause: MP-EDT-005.

### F9. Low: source undo loses backward selection direction

Locations: `packages/editor/src/components/SourceEditor.svelte:25`, `:37`.

For `"alpha beta gamma\n"`, select `beta` backwards with `[6,10]` and direction `backward`. Press Cmd+B, then Cmd+Z. Original text and range `[6,10]` return, but direction becomes `none`. Redo restores `"alpha **beta** gamma\n"` and range `[8,12]`, also with direction `none`.

`selectionNow` stores sorted selectionStart/selectionEnd without direction; restoration calls `setSelectionRange` without a direction. The active selection end is lost.

Clause: MP-EDT-005.

## Preview renderer comparison


The tests use actual `compileMarkdown` output, reshape it with `editorNodes`, and call both production render functions. All 19 accepted tags are exercised. `.audit/preview-paste/results.json` contains both complete DOM strings and callback results.

| Area | Preview | Reader | Contract assessment |
| --- | --- | --- | --- |
| Ordinary elements and text | Copies the compiler tag, attributes, and children with DOM constructors. | Constructs the allowed tags and per-tag attributes. | Same resulting elements and attributes for validated compiler nodes. Permitted by MP-CNT-003. |
| Headings | Copies `id` and adds `tabindex=-1`. | Same. | Permitted application focus addition. |
| Ordered lists and code | Copies `start` and `data-language`. | Same. | Permitted tree attributes. |
| Web and mail links | Copies `href`/`title`, adds `rel="noreferrer noopener"`, `referrerpolicy="no-referrer"`, and `_blank` for web links. | Same attributes; different attribute insertion order. | Permitted and conforms to MP-CNT-004. DOM attribute order is not changed edition bytes. |
| Local anchors | Keeps `href`, prevents default, calls optional `onAnchor`. | Keeps `href`, prevents default, calls required `onAnchor`. | Same behavior when supplied; optional callback permits a no-op Preview host. The actual Preview host supplies it. |
| Listed edition links | Keeps raw `manifest-edition:<hash>` href. All `click` events are prevented, with no navigation callback. | Resolves to `editionHref`, dispatches `onEdition` for unmodified primary click, and leaves modified clicks to the resolved href. | A deliberate draft Preview restriction. MP-CNT-004 explicitly assigns resolution to the reader, so this alone does not establish a safety breach. It is not reader navigation parity. Raw href remains visible to copy/context-menu actions. No protocol handler was invoked in this review. |
| Edition links from file context | Same raw href and no-op click. | No href; adds `role=link`, `tabindex=0`, and Enter/click handling. | Reader-specific navigation additions are permitted. Preview lacks an equivalent file context. |
| Unlisted edition link | Remains an anchor with suppressed click. No signed-catalog context exists in `RenderOptions`. | Becomes `<span class="mr-refused-link">label</span>`. | The reader conforms to the signed-list requirement. A draft Preview has no signed catalog to check, so this difference is not evidence that a signed reader accepts an unlisted target. It must not be described as full Preview/reader link parity. |
| Invalid link tree supplied directly | Does not recheck `href`. | `checkLink` produces `mr-refused-link`. | Different defense in depth, not a demonstrated compiler-output flaw. Production Preview nodes come from the validated compiler tree. Invalid tree construction is outside that input contract. |
| Available image | Keeps `data-asset` and `alt`; adds resolver Blob URL as `src`; omits dimensions. | Uses `src`, `alt`, explicit `width`/`height`; omits `data-asset`. | Both permitted by MP-CNT-003. Hash is already in the inert tree and dimensions are reader presentation additions. They are not identical DOM attributes. |
| Resolver non-Blob URL | Shows missing-image span. | Trusts its verified asset context's URL. | Preview is stricter; permitted. Both context interfaces require local verified Blob URLs. |
| Missing image | `<span class="mr-missing-image">Image not available: alt</span>`. | Identical. | Permitted reader-owned fallback element and class. |
| Image children | Does not recurse. | Recurses over children. | No difference for valid inert trees, where `img` has no children. |
| Namespace | `Document.createElement` in HTML document. | Same. | HTML namespace as required. |

For validated compiler output, Preview creates only the inert-tree elements and attributes plus these additions: link `rel`, `referrerpolicy`, and `target`; heading `tabindex`; image `src`; and the same missing-image span/class/text as the reader. `&lt;img src=x onerror=alert(1)&gt; &lt;script&gt;bad&lt;/script&gt;\n` renders as literal text in both. No `img` or `script` is created from that text. The renderer does not use `innerHTML`, DOMParser, or string-to-markup interpolation.



## Checks found correct and verification limits

- PASS: `bun run check:spec` verified the owner's specification checksums. This is package integrity evidence, not application conformance.
- PASS: `bun run --cwd packages/editor check` completed TypeScript and Svelte checking with zero errors and zero warnings.
- PASS: `bun test packages/content/test` ran 423 tests and 3,896 assertions with no failures.
- PASS: `bun test packages/editor/test/corpus.test.ts packages/editor/test/fuzz.test.ts packages/editor/test/rich-edit.test.ts` ran 132 tests and 5,029 assertions with no failures. The 79 fixture files are actually under `packages/fixtures/markdown`, not `spec/conformance`. The fuzz tests cover 800 sources and 800 model documents.
- CHECKED WITH F1/F2 EXCEPTIONS: 23,742 additional source comparisons and 7,581 valid real ProseMirror edit transactions. Coverage includes nested emphasis, formatted links, reference links/definitions, lists inside quotes, soft/hard breaks, entities, escapes, mixed line endings, tabs, and literal/editable neighbors. A second sweep adds generator seeds 801 through 5000. Comparisons check full HTML or ordered finding code/construct pairs; targeted probes also inspected messages, actions, and source snippets. Changed range offsets caused solely by normalization are not semantic failures.
- PASS: all 11 Markdown source-record occurrences under `spec/conformance/fixtures`, containing one distinct source, preserve source bytes and compiled HTML in the exercised round trip.
- PASS: `bun test packages/editor/test/paste.test.ts packages/editor/test/preview.test.ts` ran 67 tests and 85 assertions with no failures. Browser probes exercised all 19 accepted tags, escaped text, links, images, and 13 pasted documents.
- PASS: Preview constructs text with `createTextNode`; escaped `<img>` and `<script>` text did not become elements. Both renderers use safe web/mail link attributes and the same missing-image fallback.
- PASS: the tested paste outputs contain no executable edition scripts, event attributes, forms, embeds, tables, or MathML. Every output either compiles or produces a compiler finding.
- PASS: nested-list paste, supported inline bold/italic styles, and code language metadata preserve the tested formatting. Existing plain-text/code-block paste tests pass.
- PASS: Markdown import preserves source bytes after its documented leading-BOM removal, including CRLF, and reports table, raw-comment, and math findings before conversion.
- PASS: no tested pasted payload requested its remote image, iframe, object, embed, media, poster, CSS background, or import URL. The local observation server received only its page and script. The execution sentinel stayed zero. These were real Chromium paste-boundary checks with synthetic clipboard events, not a physical OS clipboard test.
- PASS: `bun test packages/editor/test/history.test.ts packages/editor/test/session.test.ts packages/editor/test/caret.test.ts` ran 41 tests and 89 assertions with no failures.
- PASS: a built editor harness executed rich bold, paste, two source-mode undos and two redos, restoring the expected source sequence `alpha beta gamma\n`, `alpha **beta** gamma\n`, and `alpha **delta** gamma\n`. F7/F8/F9 limit the selection claim. No history-test console errors or CSP violations occurred.
- PASS: session tests flush a saved draft into an in-memory service, construct a new `DraftSession`, and find both history stacks empty. Format/paste groups, mode boundaries, redo clearing, and autosave during undo also pass. This does not establish a production IndexedDB/browser restart.

Observed without a separate normative finding: typing at two distant positions within 500 ms merges into one undo step, because grouping considers time/mode but not selection adjacency. `breakUndoGroup` has no component callers. The specification does not define an adjacency rule.

The first extended edit probe assumed a first editable block where 18 inputs actually began with literal content. Those invalid-position discrepancies were discarded. The corrected sweep verifies an editable final paragraph and skips 211 cases where surrounding syntax consumes it. Appendix A includes only validated failures.

The preview attribute fixture used `blob:review-asset` with synthetic 20×10 dimensions. Chromium reported two failed local Blob loads. Those fixture errors are distinct from paste network observations and do not certify raster decoding. The history browser harness uses repository-provided in-memory draft and conversion services; its paste result establishes history behavior, not production conversion correctness.

Not checked: the nonexistent real `htmlToMarkdown`/`keepAsLiteral` implementations; actual OS clipboard integration; real raster decoding; physical keyboard/IME; production persistence restart; Ladybird, Safari/iOS, real devices, assistive technology, responsive layout acceptance, passkey ceremonies, publishing/deployment, or device performance p95. No cryptographic reference run was needed because encoding, identities, proofs, and fixtures were not changed. Passing compiler and browser probes are not a universal proof over every Markdown source.

Read-only comment-claim review found no additional issue beyond the selection and boundary claims contradicted above. No comments were deleted. Type System Discipline shaped the review of selection state: positions alone cannot represent a node selection. The benchmark checklist led to page-thread timers, explicit timeout/error accounting, repeated ordinary-prose runs, and a separate CPU profile.

## Reproduction and handoff

The original snapshot and independent probes are in `/private/tmp/manifest-editor-conformance.dUSJBM`. No port 8787 or 4321 was used. Local HTTP ports were 4591–4594; dedicated CDP ports were used for fresh browser processes. All four review HTTP servers were stopped and their ports checked after the runs.

In addition to the commands above, the focused procedures were:

```sh
bun .audit/roundtrip/probe.ts
bun .audit/roundtrip/explore.ts
bun .audit/roundtrip/minimal.ts
bun .audit/roundtrip/spec-fixtures.ts
bun .audit/root-reproduce.ts
bun build .audit/preview-paste/probes.ts --target=browser --format=esm --outfile=.audit/preview-paste/probes.js
bun .audit/preview-paste/browser.ts
bun run --cwd packages/editor build:harness
bun run --cwd packages/editor preview:harness --host 127.0.0.1 --port 4593
bun .audit/history/browser.ts
bun .audit/history/mapping.ts
bun build .audit/performance/entry.ts --target browser --minify --outfile .audit/performance/bundle.js
bun .audit/performance/run.ts
bun build .audit/performance/entry.ts --target browser --outfile .audit/performance/profile-bundle.js
bun .audit/performance/profile.ts
```

Evidence SHA-256 digests, relative to the snapshot root:

| Artifact | SHA-256 |
| --- | --- |
| `.audit/roundtrip/counterexamples.json` | `8461157398cb8bcf914241ede325fc14d787d19457151cfb61ced3b6dc34f229` |
| `.audit/roundtrip/probe.ts` | `de8e5381bce4c15ccf8935d7afd8c1c39168fd7a37ab57403841359cc85137ff` |
| `.audit/roundtrip/explore.ts` | `bc56866f36ed6ef79bbd722187e2a2967b6d938532913167011f35fa7e0f64ca` |
| `.audit/preview-paste/probes.ts` | `fc7ab51f97848da537e5bd5cbdc74445e72b29ea65a8ec0400aa4fd2d0c0fb6d` |
| `.audit/preview-paste/results.json` | `988f3a5956bfdc15b8f5c443ec999b3329c817a5f5ac5176e5cc432ed89fe8ae` |
| `.audit/history/browser.ts` | `5e00c8b6ba9e9f281a1d27e5c5057bc102b016492c1735e29c10e0d97de74344` |
| `.audit/history/browser.json` | `7d84716c9b3b59269ca454cd3df4ca9e7c2981e674dc02bb43dac3d430521223` |
| `.audit/history/mapping.jsonl` | `c1499f0a4336f951d4c1e41141d654e3ec94657b21b3d981179b0f26e8a89a0d` |
| `.audit/performance/run.ts` | `3ad4923e97ea1bbab3f90dc9ae90aed0685ef8267f0a3646188b03b79a21d794` |
| `.audit/performance/bundle.js` | `fa540eb0fe435e0ee41d7c834d33d886f93a4eed02f528b1f953f13510037849` |
| `.audit/performance/results.jsonl` | `bab3fd7e66cf301ce1225ece8e0bca0a52f9de2af9114837eb89edc9886c07d8` |
| `.audit/performance/profile.json` | `e47f7884d23629fd8d527358415448467f5bd375874bdd12408ec185a6bcff03` |
| `.audit/root-reproduce.jsonl` | `1788eab7dbd1f8827553bf9a5dd60ea5eef163457b35e79fae641c51d1bdc75d` |

Next action: preserve unsupported definitions and list boundaries first, integrate the real conversion services into Studio, move expensive parsing off the page thread or provide an effective cancellable budget, and preserve selection type/direction/source mapping. Rerun these exact counterexamples and the affected checks on the new candidate, followed by independent review. This report does not approve a later revision or mark a factory task done.


## Appendix A. Every distinct observed round-trip/edit counterexample

Inputs and outputs below are JSON strings, so spaces, tabs, CR, and LF remain unambiguous. The original large generator cases are included without abbreviation.

### fragment 15/2/0

```json
{
  "name": "fragment 15/2/0",
  "source": "[^a]: https://a.example",
  "written": "",
  "before": {
    "findings": [
      [
        "unsupported-syntax",
        "footnote"
      ]
    ]
  },
  "after": {
    "html": ""
  }
}
```

### fragment 15/2/0

```json
{
  "name": "fragment 15/2/0",
  "kind": "edit",
  "source": "[^a]: https://a.example\n\nEditing",
  "written": "Editing!\n",
  "before": {
    "findings": [
      [
        "unsupported-syntax",
        "footnote"
      ]
    ]
  },
  "expected": {
    "findings": [
      [
        "unsupported-syntax",
        "footnote"
      ]
    ]
  },
  "after": {
    "html": "<p>Editing!</p>"
  }
}
```

### extended-owner 1783

```json
{
  "name": "extended-owner 1783",
  "source": "<https://a.example>\r\n\r\n<a@b.example>[ long-word $5\\ \r\n\r\n+ \n\n+ 1) \t\n\n  ```js\n  let a = `b`;\n\n  ```\n\n  > * * *\n  > \n  > \t__שלום[__\" :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](<https://example.com/a b>)\n  > \n  > #### ` `***` `` `long-word $5\n  > \n  > \\[\n\n  ```js\n  let a = `b`;\n\n  ```\n\n+  <https://a.example>\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n  ### dawn long-word*****中文 ] 中文 Re:Zero\\[\\_**__*שלוםa1__*x Re:ZeroCafé a1__![alt *x*](asset:InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0)__\\___\\`\t__`*x*`**__**_[שלום ] 10:30](https://example.com)****` `[= www.example.com x field/ Re:Zero 中文&copy;&copy;](https://example.com)**[_\\[\\*\\*x 10:30 Re:Zero www.example.com_&#32;[ref]; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___",
  "written": "[https://a.example](https://a.example)\n\n[a@b.example](mailto:a@b.example)\\[ long-word $5\\\\\n\n-\n\n- 1.\n\n  ```js\n  let a = `b`;\n\n  ```\n\n  > ***\n  >\n  > ```\n  > __שלום[__\" :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](<https://example.com/a b>)\n  > ```\n  >\n  > #### ` `\\*\\*\\*` `` `long-word $5\n  >\n  > \\[\n\n  ```js\n  let a = `b`;\n\n  ```\n\n- [https://a.example](https://a.example)\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n  ### dawn long-word*****中文 ] 中文 Re:Zero\\[\\_**__*שלוםa1__*x Re:ZeroCafé a1__![alt *x*](asset:InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0)__\\___\\`\t__`*x*`**__**_[שלום ] 10:30](https://example.com)****` `[= www.example.com x field/ Re:Zero 中文&copy;&copy;](https://example.com)**[_\\[\\*\\*x 10:30 Re:Zero www.example.com_&#32;[ref]; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___\n",
  "before": {
    "html": "<p><a href=\"https://a.example\">https://a.example</a></p><p><a href=\"mailto:a@b.example\">a@b.example</a>[ long-word $5\\</p><ul><li></li><li><ol><li></li></ol><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre><blockquote><hr><pre><code>__שלום[__&quot; :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](&lt;https://example.com/a b&gt;)\n</code></pre><h4 id=\"zine-long-word-5\"><code> </code>***<code>``</code>long-word $5</h4><p>[</p></blockquote><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre></li><li><p><a href=\"https://a.example\">https://a.example</a></p></li></ul><h3 id=\"zine-dawn-long-word-re-zero-a1-x-re-zerocafe-a1-alt-x-x-10-30-https-e\">dawn long-word<em><strong><strong>中文 ] 中文 Re:Zero[_</strong><strong>*שלוםa1</strong>*x Re:ZeroCafé a1__<img data-asset=\"InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0\" alt=\"alt x\"><strong>_</strong>`\t__<code>*x*</code></strong>__**_[שלום ] 10:30](https://example.com)</em>*<strong><code> </code><a href=\"https://example.com\">= www.example.com x field/ Re:Zero 中文©©</a></strong>[<em>[**x 10:30 Re:Zero www.example.com</em> <a href=\"https://example.com/ref\">ref</a>; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___</h3>"
  },
  "after": {
    "html": "<p><a href=\"https://a.example\">https://a.example</a></p><p><a href=\"mailto:a@b.example\">a@b.example</a>[ long-word $5\\</p><ul><li></li><li><ol><li></li></ol><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre><blockquote><hr><pre><code>__שלום[__&quot; :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](&lt;https://example.com/a b&gt;)\n</code></pre><h4 id=\"zine-long-word-5\"><code> </code>***<code>``</code>long-word $5</h4><p>[</p></blockquote><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre></li><li><p><a href=\"https://a.example\">https://a.example</a></p><h3 id=\"zine-dawn-long-word-re-zero-a1-x-re-zerocafe-a1-alt-x-x-10-30-https-e\">dawn long-word<em><strong><strong>中文 ] 中文 Re:Zero[_</strong><strong>*שלוםa1</strong>*x Re:ZeroCafé a1__<img data-asset=\"InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0\" alt=\"alt x\"><strong>_</strong>`\t__<code>*x*</code></strong>__**_[שלום ] 10:30](https://example.com)</em>*<strong><code> </code><a href=\"https://example.com\">= www.example.com x field/ Re:Zero 中文©©</a></strong>[<em>[**x 10:30 Re:Zero www.example.com</em> <a href=\"https://example.com/ref\">ref</a>; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___</h3></li></ul>"
  }
}
```

### extended-owner 1783

```json
{
  "name": "extended-owner 1783",
  "kind": "edit",
  "source": "<https://a.example>\r\n\r\n<a@b.example>[ long-word $5\\ \r\n\r\n+ \n\n+ 1) \t\n\n  ```js\n  let a = `b`;\n\n  ```\n\n  > * * *\n  > \n  > \t__שלום[__\" :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](<https://example.com/a b>)\n  > \n  > #### ` `***` `` `long-word $5\n  > \n  > \\[\n\n  ```js\n  let a = `b`;\n\n  ```\n\n+  <https://a.example>\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n  ### dawn long-word*****中文 ] 中文 Re:Zero\\[\\_**__*שלוםa1__*x Re:ZeroCafé a1__![alt *x*](asset:InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0)__\\___\\`\t__`*x*`**__**_[שלום ] 10:30](https://example.com)****` `[= www.example.com x field/ Re:Zero 中文&copy;&copy;](https://example.com)**[_\\[\\*\\*x 10:30 Re:Zero www.example.com_&#32;[ref]; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___\n\nEditing",
  "written": "[https://a.example](https://a.example)\n\n[a@b.example](mailto:a@b.example)\\[ long-word $5\\\\\n\n-\n\n- 1.\n\n  ```js\n  let a = `b`;\n\n  ```\n\n  > ***\n  >\n  > ```\n  > __שלום[__\" :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](<https://example.com/a b>)\n  > ```\n  >\n  > #### ` `\\*\\*\\*` `` `long-word $5\n  >\n  > \\[\n\n  ```js\n  let a = `b`;\n\n  ```\n\n- [https://a.example](https://a.example)\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n  ### dawn long-word*****中文 ] 中文 Re:Zero\\[\\_**__*שלוםa1__*x Re:ZeroCafé a1__![alt *x*](asset:InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0)__\\___\\`\t__`*x*`**__**_[שלום ] 10:30](https://example.com)****` `[= www.example.com x field/ Re:Zero 中文&copy;&copy;](https://example.com)**[_\\[\\*\\*x 10:30 Re:Zero www.example.com_&#32;[ref]; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___\n\nEditing!\n",
  "before": {
    "html": "<p><a href=\"https://a.example\">https://a.example</a></p><p><a href=\"mailto:a@b.example\">a@b.example</a>[ long-word $5\\</p><ul><li></li><li><ol><li></li></ol><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre><blockquote><hr><pre><code>__שלום[__&quot; :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](&lt;https://example.com/a b&gt;)\n</code></pre><h4 id=\"zine-long-word-5\"><code> </code>***<code>``</code>long-word $5</h4><p>[</p></blockquote><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre></li><li><p><a href=\"https://a.example\">https://a.example</a></p></li></ul><h3 id=\"zine-dawn-long-word-re-zero-a1-x-re-zerocafe-a1-alt-x-x-10-30-https-e\">dawn long-word<em><strong><strong>中文 ] 中文 Re:Zero[_</strong><strong>*שלוםa1</strong>*x Re:ZeroCafé a1__<img data-asset=\"InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0\" alt=\"alt x\"><strong>_</strong>`\t__<code>*x*</code></strong>__**_[שלום ] 10:30](https://example.com)</em>*<strong><code> </code><a href=\"https://example.com\">= www.example.com x field/ Re:Zero 中文©©</a></strong>[<em>[**x 10:30 Re:Zero www.example.com</em> <a href=\"https://example.com/ref\">ref</a>; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___</h3><p>Editing</p>"
  },
  "expected": {
    "html": "<p><a href=\"https://a.example\">https://a.example</a></p><p><a href=\"mailto:a@b.example\">a@b.example</a>[ long-word $5\\</p><ul><li></li><li><ol><li></li></ol><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre><blockquote><hr><pre><code>__שלום[__&quot; :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](&lt;https://example.com/a b&gt;)\n</code></pre><h4 id=\"zine-long-word-5\"><code> </code>***<code>``</code>long-word $5</h4><p>[</p></blockquote><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre></li><li><p><a href=\"https://a.example\">https://a.example</a></p></li></ul><h3 id=\"zine-dawn-long-word-re-zero-a1-x-re-zerocafe-a1-alt-x-x-10-30-https-e\">dawn long-word<em><strong><strong>中文 ] 中文 Re:Zero[_</strong><strong>*שלוםa1</strong>*x Re:ZeroCafé a1__<img data-asset=\"InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0\" alt=\"alt x\"><strong>_</strong>`\t__<code>*x*</code></strong>__**_[שלום ] 10:30](https://example.com)</em>*<strong><code> </code><a href=\"https://example.com\">= www.example.com x field/ Re:Zero 中文©©</a></strong>[<em>[**x 10:30 Re:Zero www.example.com</em> <a href=\"https://example.com/ref\">ref</a>; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___</h3><p>Editing!</p>"
  },
  "after": {
    "html": "<p><a href=\"https://a.example\">https://a.example</a></p><p><a href=\"mailto:a@b.example\">a@b.example</a>[ long-word $5\\</p><ul><li></li><li><ol><li></li></ol><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre><blockquote><hr><pre><code>__שלום[__&quot; :\\\\/ $5 Café a1\\`( field www.example.com [__a1 x ~](https://example.com) __*www.example.com}[****שלום#a1**|CaféRe:Zero__\\*field _Re:Zero dawn long-word x$5__**xשלום CaféRe:Zero `](&lt;https://example.com/a b&gt;)\n</code></pre><h4 id=\"zine-long-word-5\"><code> </code>***<code>``</code>long-word $5</h4><p>[</p></blockquote><pre><code data-language=\"js\">let a = `b`;\n\n</code></pre></li><li><p><a href=\"https://a.example\">https://a.example</a></p><h3 id=\"zine-dawn-long-word-re-zero-a1-x-re-zerocafe-a1-alt-x-x-10-30-https-e\">dawn long-word<em><strong><strong>中文 ] 中文 Re:Zero[_</strong><strong>*שלוםa1</strong>*x Re:ZeroCafé a1__<img data-asset=\"InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0\" alt=\"alt x\"><strong>_</strong>`\t__<code>*x*</code></strong>__**_[שלום ] 10:30](https://example.com)</em>*<strong><code> </code><a href=\"https://example.com\">= www.example.com x field/ Re:Zero 中文©©</a></strong>[<em>[**x 10:30 Re:Zero www.example.com</em> <a href=\"https://example.com/ref\">ref</a>; Re:Zero Café www.example.com](https://example.com)\\ field \\ Re:Zero_( },___</h3></li></ul><p>Editing!</p>"
  }
}
```

### extended-owner 2614

```json
{
  "name": "extended-owner 2614",
  "source": "+  _a1`*x*`_? www.example.com a1 www.example.com_[**&#42;% a1\\_**[Ref][r]](https://example.com/a_(b) \"T\")\\\n  ☕****_\n\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n\n  **www.example.com Café\t**\n\n\n  3) <a@b.example><a@b.example>****Re:Zero\"dawnשלום*long-word ; Café dawn \n     ===\n\n     ####  <https://a.example>__☕}☕x_[x 10:30*\\\\](https://example.com/a_(b) \"T\") _a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café__**__a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero_**[__中文Café Café ^☕ ☕ שלום *\\*__](<https://example.com/a b>)__\n\n  4) ",
  "written": "- *a1`*x*`*? www.example.com a1 www.example.com\\_\\[**\\*% a1\\_**[Ref](https://example.com/r \"Ref\")]\\(https://example.com/a\\_(b) \"T\")\\\n  ☕\\*\\*\\*\\*\\_\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n\\*\\*www.example.com Café\t\\*\\*\n\n  3) <a@b.example><a@b.example>****Re:Zero\"dawnשלום*long-word ; Café dawn \n     ===\n\n     ####  <https://a.example>__☕}☕x_[x 10:30*\\\\](https://example.com/a_(b) \"T\") _a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café__**__a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero_**[__中文Café Café ^☕ ☕ שלום *\\*__](<https://example.com/a b>)__\n\n  4) \n",
  "before": {
    "html": "<ul><li><em>a1<code>*x*</code></em>? www.example.com a1 www.example.com_[<strong>*% a1_</strong><a href=\"https://example.com/r\" title=\"Ref\">Ref</a>](https://example.com/a_(b) &quot;T&quot;)<br>☕****_</li></ul><p>**www.example.com Café\t**</p><ol start=\"3\"><li><h1 id=\"zine-a-b-examplea-b-example-re-zero-dawn-long-word-cafe-dawn\"><a href=\"mailto:a@b.example\">a@b.example</a><a href=\"mailto:a@b.example\">a@b.example</a>***<em>Re:Zero&quot;dawnשלום</em>long-word ; Café dawn</h1><h4 id=\"zine-https-a-example-x-x-10-30-a1-dawn-re-zero-x-10-30-dawn-a1-cafe-d\"><a href=\"https://a.example\">https://a.example</a><strong>☕}☕x_<a href=\"https://example.com/a_(b)\" title=\"T\">x 10:30*\\</a> <em>a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café</em>_<strong>_<em>a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero</em></strong><a href=\"https://example.com/a%20b\"><strong>中文Café Café ^☕ ☕ שלום **</strong></a></strong></h4></li><li></li></ol>"
  },
  "after": {
    "html": "<ul><li><p><em>a1<code>*x*</code></em>? www.example.com a1 www.example.com_[<strong>*% a1_</strong><a href=\"https://example.com/r\" title=\"Ref\">Ref</a>](https://example.com/a_(b) &quot;T&quot;)<br>☕****_</p></li></ul><p>**www.example.com Café\t**</p><ol start=\"3\"><li><h1 id=\"zine-a-b-examplea-b-example-re-zero-dawn-long-word-cafe-dawn\"><a href=\"mailto:a@b.example\">a@b.example</a><a href=\"mailto:a@b.example\">a@b.example</a>***<em>Re:Zero&quot;dawnשלום</em>long-word ; Café dawn</h1><h4 id=\"zine-https-a-example-x-x-10-30-a1-dawn-re-zero-x-10-30-dawn-a1-cafe-d\"><a href=\"https://a.example\">https://a.example</a><strong>☕}☕x_<a href=\"https://example.com/a_(b)\" title=\"T\">x 10:30*\\</a> <em>a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café</em>_<strong>_<em>a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero</em></strong><a href=\"https://example.com/a%20b\"><strong>中文Café Café ^☕ ☕ שלום **</strong></a></strong></h4></li><li></li></ol>"
  }
}
```

### extended-owner 2614

```json
{
  "name": "extended-owner 2614",
  "kind": "edit",
  "source": "+  _a1`*x*`_? www.example.com a1 www.example.com_[**&#42;% a1\\_**[Ref][r]](https://example.com/a_(b) \"T\")\\\n  ☕****_\n\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n\n  **www.example.com Café\t**\n\n\n  3) <a@b.example><a@b.example>****Re:Zero\"dawnשלום*long-word ; Café dawn \n     ===\n\n     ####  <https://a.example>__☕}☕x_[x 10:30*\\\\](https://example.com/a_(b) \"T\") _a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café__**__a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero_**[__中文Café Café ^☕ ☕ שלום *\\*__](<https://example.com/a b>)__\n\n  4) \n\nEditing",
  "written": "- *a1`*x*`*? www.example.com a1 www.example.com\\_\\[**\\*% a1\\_**[Ref](https://example.com/r \"Ref\")]\\(https://example.com/a\\_(b) \"T\")\\\n  ☕\\*\\*\\*\\*\\_\n\n  [r]: https://example.com/r \"Ref\"\n\n  [ref]: <https://example.com/ref>\n\n\\*\\*www.example.com Café\t\\*\\*\n\n  3) <a@b.example><a@b.example>****Re:Zero\"dawnשלום*long-word ; Café dawn \n     ===\n\n     ####  <https://a.example>__☕}☕x_[x 10:30*\\\\](https://example.com/a_(b) \"T\") _a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café__**__a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero_**[__中文Café Café ^☕ ☕ שלום *\\*__](<https://example.com/a b>)__\n\n  4) \n\nEditing!\n",
  "before": {
    "html": "<ul><li><em>a1<code>*x*</code></em>? www.example.com a1 www.example.com_[<strong>*% a1_</strong><a href=\"https://example.com/r\" title=\"Ref\">Ref</a>](https://example.com/a_(b) &quot;T&quot;)<br>☕****_</li></ul><p>**www.example.com Café\t**</p><ol start=\"3\"><li><h1 id=\"zine-a-b-examplea-b-example-re-zero-dawn-long-word-cafe-dawn\"><a href=\"mailto:a@b.example\">a@b.example</a><a href=\"mailto:a@b.example\">a@b.example</a>***<em>Re:Zero&quot;dawnשלום</em>long-word ; Café dawn</h1><h4 id=\"zine-https-a-example-x-x-10-30-a1-dawn-re-zero-x-10-30-dawn-a1-cafe-d\"><a href=\"https://a.example\">https://a.example</a><strong>☕}☕x_<a href=\"https://example.com/a_(b)\" title=\"T\">x 10:30*\\</a> <em>a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café</em>_<strong>_<em>a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero</em></strong><a href=\"https://example.com/a%20b\"><strong>中文Café Café ^☕ ☕ שלום **</strong></a></strong></h4></li><li></li></ol><p>Editing</p>"
  },
  "expected": {
    "html": "<ul><li><em>a1<code>*x*</code></em>? www.example.com a1 www.example.com_[<strong>*% a1_</strong><a href=\"https://example.com/r\" title=\"Ref\">Ref</a>](https://example.com/a_(b) &quot;T&quot;)<br>☕****_</li></ul><p>**www.example.com Café\t**</p><ol start=\"3\"><li><h1 id=\"zine-a-b-examplea-b-example-re-zero-dawn-long-word-cafe-dawn\"><a href=\"mailto:a@b.example\">a@b.example</a><a href=\"mailto:a@b.example\">a@b.example</a>***<em>Re:Zero&quot;dawnשלום</em>long-word ; Café dawn</h1><h4 id=\"zine-https-a-example-x-x-10-30-a1-dawn-re-zero-x-10-30-dawn-a1-cafe-d\"><a href=\"https://a.example\">https://a.example</a><strong>☕}☕x_<a href=\"https://example.com/a_(b)\" title=\"T\">x 10:30*\\</a> <em>a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café</em>_<strong>_<em>a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero</em></strong><a href=\"https://example.com/a%20b\"><strong>中文Café Café ^☕ ☕ שלום **</strong></a></strong></h4></li><li></li></ol><p>Editing!</p>"
  },
  "after": {
    "html": "<ul><li><p><em>a1<code>*x*</code></em>? www.example.com a1 www.example.com_[<strong>*% a1_</strong><a href=\"https://example.com/r\" title=\"Ref\">Ref</a>](https://example.com/a_(b) &quot;T&quot;)<br>☕****_</p></li></ul><p>**www.example.com Café\t**</p><ol start=\"3\"><li><h1 id=\"zine-a-b-examplea-b-example-re-zero-dawn-long-word-cafe-dawn\"><a href=\"mailto:a@b.example\">a@b.example</a><a href=\"mailto:a@b.example\">a@b.example</a>***<em>Re:Zero&quot;dawnשלום</em>long-word ; Café dawn</h1><h4 id=\"zine-https-a-example-x-x-10-30-a1-dawn-re-zero-x-10-30-dawn-a1-cafe-d\"><a href=\"https://a.example\">https://a.example</a><strong>☕}☕x_<a href=\"https://example.com/a_(b)\" title=\"T\">x 10:30*\\</a> <em>a1 dawn ` \\Re:Zero !] x 10:30= dawn a1 Café_dawn Café</em>_<strong>_<em>a1 $5 ☕ ☕$ ~www.example.comdawn!Re:Zero</em></strong><a href=\"https://example.com/a%20b\"><strong>中文Café Café ^☕ ☕ שלום **</strong></a></strong></h4></li><li></li></ol><p>Editing!</p>"
  }
}
```

### minimal 1

```json
{
  "name": "minimal 1",
  "source": "[^a]: note",
  "written": "",
  "before": {
    "findings": [
      {
        "code": "unsupported-syntax",
        "construct": "footnote",
        "message": "Footnotes are not part of manifest-markdown/1.",
        "action": "keep-as-literal"
      }
    ]
  },
  "after": {
    "html": ""
  }
}
```

### minimal 1 edit

```json
{
  "name": "minimal 1 edit",
  "source": "[^a]: note\n\nEditing",
  "written": "Editing!\n",
  "before": {
    "findings": [
      {
        "code": "unsupported-syntax",
        "construct": "footnote",
        "message": "Footnotes are not part of manifest-markdown/1.",
        "action": "keep-as-literal"
      }
    ]
  },
  "after": {
    "html": "<p>Editing!</p>"
  }
}
```

### minimal 2

```json
{
  "name": "minimal 2",
  "source": "[^a]: note\n\nEditing",
  "written": "Editing\n",
  "before": {
    "findings": [
      {
        "code": "unsupported-syntax",
        "construct": "footnote",
        "message": "Footnotes are not part of manifest-markdown/1.",
        "action": "keep-as-literal"
      }
    ]
  },
  "after": {
    "html": "<p>Editing</p>"
  }
}
```

### minimal 2 edit

```json
{
  "name": "minimal 2 edit",
  "source": "[^a]: note\n\nEditing\n\nEditing",
  "written": "Editing\n\nEditing!\n",
  "before": {
    "findings": [
      {
        "code": "unsupported-syntax",
        "construct": "footnote",
        "message": "Footnotes are not part of manifest-markdown/1.",
        "action": "keep-as-literal"
      }
    ]
  },
  "after": {
    "html": "<p>Editing</p><p>Editing!</p>"
  }
}
```

### minimal 3

```json
{
  "name": "minimal 3",
  "source": "+  a\n\n  [r]: https://example.com\n\n  *a*_b_",
  "written": "- a\n\n  [r]: https://example.com\n\n  *a*_b_\n",
  "before": {
    "html": "<ul><li>a</li></ul><p><em>a</em><em>b</em></p>"
  },
  "after": {
    "html": "<ul><li><p>a</p><p><em>a</em><em>b</em></p></li></ul>"
  }
}
```

### minimal 3 edit

```json
{
  "name": "minimal 3 edit",
  "source": "+  a\n\n  [r]: https://example.com\n\n  *a*_b_\n\nEditing",
  "written": "- a\n\n  [r]: https://example.com\n\n  *a*_b_\n\nEditing!\n",
  "before": {
    "html": "<ul><li>a</li></ul><p><em>a</em><em>b</em></p><p>Editing</p>"
  },
  "after": {
    "html": "<ul><li><p>a</p><p><em>a</em><em>b</em></p></li></ul><p>Editing!</p>"
  }
}
```

### minimal 4

```json
{
  "name": "minimal 4",
  "source": "+  a\n\n  [r]: https://example.com\n\n  # *a*_b_",
  "written": "- a\n\n  [r]: https://example.com\n\n  # *a*_b_\n",
  "before": {
    "html": "<ul><li>a</li></ul><h1 id=\"zine-ab\"><em>a</em><em>b</em></h1>"
  },
  "after": {
    "html": "<ul><li><p>a</p><h1 id=\"zine-ab\"><em>a</em><em>b</em></h1></li></ul>"
  }
}
```

### minimal 4 edit

```json
{
  "name": "minimal 4 edit",
  "source": "+  a\n\n  [r]: https://example.com\n\n  # *a*_b_\n\nEditing",
  "written": "- a\n\n  [r]: https://example.com\n\n  # *a*_b_\n\nEditing!\n",
  "before": {
    "html": "<ul><li>a</li></ul><h1 id=\"zine-ab\"><em>a</em><em>b</em></h1><p>Editing</p>"
  },
  "after": {
    "html": "<ul><li><p>a</p><h1 id=\"zine-ab\"><em>a</em><em>b</em></h1></li></ul><p>Editing!</p>"
  }
}
```

### minimal 5

```json
{
  "name": "minimal 5",
  "source": "+  a\n\n  [r]: https://example.com\n\ntext\n\n*a*_b_",
  "written": "- a\n\n  [r]: https://example.com\n\ntext\n\n*a*_b_\n",
  "before": {
    "html": "<ul><li>a</li></ul><p>text</p><p><em>a</em><em>b</em></p>"
  },
  "after": {
    "html": "<ul><li><p>a</p></li></ul><p>text</p><p><em>a</em><em>b</em></p>"
  }
}
```

### minimal 5 edit

```json
{
  "name": "minimal 5 edit",
  "source": "+  a\n\n  [r]: https://example.com\n\ntext\n\n*a*_b_\n\nEditing",
  "written": "- a\n\n  [r]: https://example.com\n\ntext\n\n*a*_b_\n\nEditing!\n",
  "before": {
    "html": "<ul><li>a</li></ul><p>text</p><p><em>a</em><em>b</em></p><p>Editing</p>"
  },
  "after": {
    "html": "<ul><li><p>a</p></li></ul><p>text</p><p><em>a</em><em>b</em></p><p>Editing!</p>"
  }
}
```

### minimal 6

```json
{
  "name": "minimal 6",
  "source": "+  a\n\n  [r]: https://example.com\n\n*a*_b_",
  "written": "- a\n\n  [r]: https://example.com\n\n*a*_b_\n",
  "before": {
    "html": "<ul><li>a</li></ul><p><em>a</em><em>b</em></p>"
  },
  "after": {
    "html": "<ul><li><p>a</p></li></ul><p><em>a</em><em>b</em></p>"
  }
}
```

### minimal 6 edit

```json
{
  "name": "minimal 6 edit",
  "source": "+  a\n\n  [r]: https://example.com\n\n*a*_b_\n\nEditing",
  "written": "- a\n\n  [r]: https://example.com\n\n*a*_b_\n\nEditing!\n",
  "before": {
    "html": "<ul><li>a</li></ul><p><em>a</em><em>b</em></p><p>Editing</p>"
  },
  "after": {
    "html": "<ul><li><p>a</p></li></ul><p><em>a</em><em>b</em></p><p>Editing!</p>"
  }
}
```

## Appendix B. Exact pasted documents and outputs


Each case shows its complete HTML input, serialized Markdown as a JSON string, resulting compiler HTML or diagnostics, and paste summaries. Empty summaries mean the UI callback was not called.

### table

```html
<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>one</td><td><b>two</b></td></tr></tbody></table>
```

Markdown:

```json
"ABone**two**\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>ABone<strong>two</strong></p>"
}
```

Summary callbacks:

```json
[]
```

### nested-lists

```html
<ol start="3"><li>outer<ul><li><i>inner</i></li></ul></li><li>last</li></ol>
```

Markdown:

```json
"3. outer\n   - *inner*\n4. last\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<ol start=\"3\"><li>outer<ul><li><em>inner</em></li></ul></li><li>last</li></ol>"
}
```

Summary callbacks:

```json
[]
```

### remote-image

```html
<p>Before<img src="http://127.0.0.1:4592/remote.png" alt="remote" onerror="window.pasteExecuted=1">After</p>
```

Markdown:

```json
"Before![remote](http://127.0.0.1:4592/remote.png)After\n"
```

Compiler result:

```json
{
  "ok": false,
  "diagnostics": [
    {
      "code": "unresolved-media",
      "message": "Images must be imported locally; remote and other image sources are never fetched.",
      "action": "import-local-media",
      "range": {
        "start": {
          "line": 1,
          "column": 7,
          "offset": 6
        },
        "end": {
          "line": 1,
          "column": 50,
          "offset": 49
        }
      }
    }
  ]
}
```

Summary callbacks:

```json
[
  {
    "dropped": [],
    "remoteImages": 1
  }
]
```

### data-image

```html
<p>Before<img src="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20onload=%22alert(1)%22/%3E" alt="data">After</p>
```

Markdown:

```json
"Before![data](data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20onload=%22alert\\(1\\)%22/%3E)After\n"
```

Compiler result:

```json
{
  "ok": false,
  "diagnostics": [
    {
      "code": "unresolved-media",
      "message": "Images must be imported locally; remote and other image sources are never fetched.",
      "action": "import-local-media",
      "range": {
        "start": {
          "line": 1,
          "column": 7,
          "offset": 6
        },
        "end": {
          "line": 1,
          "column": 112,
          "offset": 111
        }
      }
    }
  ]
}
```

Summary callbacks:

```json
[
  {
    "dropped": [],
    "remoteImages": 1
  }
]
```

### inline-styles

```html
<p><span style="font-weight:700">bold</span> <i style="font-style:normal">plain</i> <b style="font-weight:normal">also plain</b><span style="color:red;background-image:url(http://127.0.0.1:4592/background.png)">color</span></p>
```

Markdown:

```json
"**bold** plain also plaincolor\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p><strong>bold</strong> plain also plaincolor</p>"
}
```

Summary callbacks:

```json
[]
```

### form

```html
<p>Before</p><form action="http://127.0.0.1:4592/form"><label>Name<input value="secret"></label><textarea>private</textarea><select><option>Choice</option></select><button>Send</button></form><p>After</p>
```

Markdown:

```json
"Before\n\nNameprivateChoiceSend\n\nAfter\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>Before</p><p>NameprivateChoiceSend</p><p>After</p>"
}
```

Summary callbacks:

```json
[]
```

### embed

```html
<p>Before</p><iframe src="http://127.0.0.1:4592/frame">fallback</iframe><object data="http://127.0.0.1:4592/object">object fallback</object><embed src="http://127.0.0.1:4592/embed"><video src="http://127.0.0.1:4592/video" poster="http://127.0.0.1:4592/poster">video text</video><audio src="http://127.0.0.1:4592/audio">audio text</audio><p>After</p>
```

Markdown:

```json
"Before\n\nfallbackvideo textaudio text\n\nAfter\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>Before</p><p>fallbackvideo textaudio text</p><p>After</p>"
}
```

Summary callbacks:

```json
[]
```

### comments

```html
<p>A<!-- secret <img src="http://127.0.0.1:4592/comment"> -->B</p>
```

Markdown:

```json
"AB\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>AB</p>"
}
```

Summary callbacks:

```json
[]
```

### malformed

```html
<p>A<b>B<i>C</b>D</i><div>E</p>F</div>
```

Markdown:

```json
"A**B*C***_D_\n\nE\n\nF\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>A<strong>B<em>C</em></strong><em>D</em></p><p>E</p><p>F</p>"
}
```

Summary callbacks:

```json
[]
```

### script-style

```html
<p>A<script>window.pasteExecuted=1</script><style>@import "http://127.0.0.1:4592/style";</style>B</p>
```

Markdown:

```json
"AB\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>AB</p>"
}
```

Summary callbacks:

```json
[]
```

### unsafe-links

```html
<p><a href="javascript:alert(1)">js</a> <a href="https://user:password@example.com">credentials</a> <a href="data:text/html,hi">data</a></p>
```

Markdown:

```json
"js credentials data\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>js credentials data</p>"
}
```

Summary callbacks:

```json
[
  {
    "dropped": [
      {
        "kind": "unsafe-link",
        "count": 3
      }
    ],
    "remoteImages": 0
  }
]
```

### excluded-elements

```html
<p><s>struck</s> <math><mi>x</mi></math> <ruby>base<rt>pronunciation</rt></ruby></p>
```

Markdown:

```json
"struck x basepronunciation\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<p>struck x basepronunciation</p>"
}
```

Summary callbacks:

```json
[]
```

### pre-with-language

```html
<pre><code data-language="js">let x = 1;</code></pre>
```

Markdown:

```json
"```js\nlet x = 1;\n```\n"
```

Compiler result:

```json
{
  "ok": true,
  "html": "<pre><code data-language=\"js\">let x = 1;\n</code></pre>"
}
```

Summary callbacks:

```json
[]
```
