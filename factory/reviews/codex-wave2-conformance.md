Goal: independently review draft links, authority transitions, link policy, source budgets, and compiler isolation against the wave2 brief. Do not edit source files.

Verdict: changes required. The frozen fixtures and normal authority chains interoperate, and the tested publication compiler runs in a terminable Worker. The defects below remain.

Reviewed revision: `4b108f047a84b38091f45cef3bd6f150c05293fd`, 2026-11-21. All source lines and results refer to a `git archive` snapshot at `/private/tmp/manifest-wave2-4b108f0`, called `E` below. The shared checkout advanced during review. This report does not approve those later revisions.
Run evidence: root `gpt-6-astra/ultra`, thread `01a2007f-fe86-7951-a130-4d22ab0b1f36`; draft, authority, and link reviewers `gpt-6.2-sol/xhigh`; editor-path follow-up `gpt-6.2-sol/high`. The authority and editor-path reviewers stopped before their final responses; the root inspected their retained work, reran the authority probes/Python comparisons, and completed the browser editor check. No application/specification source was edited, no excluded worktree directory was accessed, and ports 8787/4321 were unused. No task was integrated or marked done.
Contracts: `spec/README.md`, relevant PRD chapters, `policy.json`, `operations.json`, `DRAFTS.md`, DraftShare schema/fixtures/edge checks, `PROTOCOL.md §4/§7`, `CONTENT.md MP-CNT-001/002/004`, applicable task definitions, and `factory/amendments.md`.

1. **Medium. Draft codec accepts unresolved image references and invalid rasters.** `packages/protocol/src/draft.ts:86`, `:108`, `:140`. Clone `spec/fixtures/draft-share.json` and set `markdown` to `![Hills](asset:rMNbZpyXundC06v9vNEAdVJEIWLFrcFj38QyN2cv8u0)` with `assets:[]`: both encode and decode succeed. They also accept a matching-hash `image/png` record with width/height 4, byteLength 24, and data encoding 24 bytes of `0x01`. A real 96×60 PNG declared as 95×60 also decodes successfully. The existing reader raster checker rejects the latter two as `type-mismatch` and `dimensions`. An unreferenced optimized PNG is also accepted. Clauses: MP-DRF-003 requires exact image/asset resolution; MP-DRF-004/008 require bounded raster validation; PROTOCOL's AssetRecord contract requires matching final bytes/dimensions. This demonstrates codec acceptance, not unsafe browser rendering. Reproduction: `E/evidence-draft/differential.ts`.

2. **Medium. Encoding can return a digest for different bytes.** `packages/protocol/src/draft.ts:108` through `:115`. Start `encodeDraftShare(share, {outputFormat:'file'})` on the fixture, `await Promise.resolve()`, then set `share.title = 'Changed during compression'`. The gzip decodes to title `After midnight`, but the returned digest is `fkeP6HXYe7NdiafOmaI-dn3vCFWRbIDeY8wasLa5KJk`; the digest of those bytes is `pVguO1rfV0e1zrz5FYzxBhPviC4P2mjKCw1Hv4hkUWo`. The function serializes before compression and hashes mutable input afterward. Clauses: MP-DRF-003/008. The root reran this reproduction with identical output.

3. **Medium. Transition preparation requests proofs for invalid history.** `packages/protocol/src/transition.ts:61` through `:93`. Give `beginAuthorityTransition` a history with epoch zero followed by a body at epoch 4, then add a valid new key authorized by the founder. It returns two requests for epoch 5 and invokes the nonce supplier twice. Missing or wrong-commitment founding proofs likewise return two requests. The function reads the last body without validating the preceding history. Clause: PROTOCOL §4.1 requires contiguous epochs and the founding proof; brief item 2 requires enforcement before requesting proofs. Source tracing shows assembly's chain verifier rejects these histories; this finding demonstrates unnecessary authorization work, not acceptance of a forged chain.

4. **Medium. Transition assembly does not reapply schema/resource constraints.** `packages/protocol/src/transition.ts:114` through `:135`, `packages/protocol/src/authority.ts:91`. Supply a constructed or altered `PendingTransition` and synthetic proofs for its exact commitment. `completeAuthorityTransition` returns a completed chain with zero active keys, nine active keys/ten approvals, a `v:2` body, or a 33rd transition at epoch 33 with 34 certificates. `beginAuthorityTransition` enforces the key/epoch limits and generates version 1, but completion never parses the body/certificate or enforces chain length. Both the TypeScript bundle inspector and Python reference reject the assembled artifacts. Clauses: PROTOCOL §4.1 requires version 1, 1–8 keys, at most nine approvals, and at most 32 transitions. No reader signature bypass was observed. Reproduction: `E/evidence-authority/probe.ts`, `root-probe.log`, `root-reference.log`.

5. **Medium. The mailto grammar does not match RFC 6068.** `packages/content/src/policy.ts:156` through `:159`, `:232` through `:242`. `mailto:a@example.test?subject`, `mailto:joe@example.com?cc=bob@example.com?body=hello`, `mailto:Mike&family@example.org`, and `mailto:%FF@example.test` pass `checkLink`, HTML validation, and Markdown compilation. Header fields lack mandatory `=`, reserved characters remain unescaped, and percent octets need not be valid UTF-8. Conversely, valid `mailto:%22a..b%22@example.org` and `mailto:a@%5B127.0.0.1%5D` return `malformed`. Clause: MP-CNT-004's mailto-address allowance; [RFC 6068 §2](https://www.rfc-editor.org/rfc/rfc6068#section-2) and its [explicit invalid second-question-mark example](https://www.rfc-editor.org/rfc/rfc6068#section-6.1). No mail application was opened.

6. **Medium. Literal NUL still bypasses link-control rejection.** `packages/content/src/markdown/compile.ts:213`, `:287` through `:289`. With an actual U+0000 in `[x](<https://example.com/a\u0000b>)`, compilation returns `ok:true` and `<p><a href="https://example.com/a%EF%BF%BDb">x</a></p>` without diagnostics. Bare destinations and link definitions reproduce it. mdast replaces NUL with U+FFFD before the emitter sees the destination. Direct HTML rejects it as `forbidden-character/U+0000`. Clause: MP-CNT-004 requires embedded C0 rejection before URL parsing. Prior content finding 5 is therefore only partly fixed.

7. **Low. Valid long zero-prefixed ports are rejected.** `packages/content/src/policy.ts:155`, `:253`. `https://example.com:000443/` returns `malformed`, while Bun and Chromium both parse it as `https://example.com/`. The five-character port limit adds a restriction absent from MP-CNT-004. The [URL Standard port state](https://url.spec.whatwg.org/#port-state) checks the numeric port, not a five-character spelling limit.

8. **Medium. The source budget refuses publishable documents below the published limits.** `packages/content/src/markdown/budget.ts:309`, `:169`, `:334`. Each of these returns `limit-exceeded` from the pre-scan and production compiler, although `compileUnbounded` accepts it:
   - `'['.repeat(33) + 'a' + ']'.repeat(33)`: 67 source bytes, 74 HTML bytes, one paragraph containing literal brackets. Literal brackets are counted as element depth.
   - `'> a\n' + 'b\n'.repeat(2001)`: 4,006 source bytes, 4,035 HTML bytes. It exceeds the unpublished lazy-line work threshold.
   - `'*a '.repeat(1500) + 'b' + ' a_'.repeat(1500)`: 9,001 source bytes, 9,008 HTML bytes. Unmatched markers exceed another unpublished work threshold.
   Clauses: MP-CNT-001 and `policy.json`'s document byte/node/depth limits; brief item 4 explicitly requires no false refusals. The implementer's 42 budget tests, including its 5,000-input differential, passed. These additional inputs expose the gap. Reproduction: `E/evidence-budget/probe.ts`, `first-probes.log`, `bounded-false-refusals.log`.

Correct checks and limits of the results:

- PASS, draft fixtures: URL and file decode to the exact 520 canonical bytes and digest `pVguO1rfV0e1zrz5FYzxBhPviC4P2mjKCw1Hv4hkUWo`; the 512-character archived link carries the exact 361-byte archived gzip member. Fresh encoding can use different gzip bytes without changing identity.
- PASS, draft rejection matrix: CE-007–013 return `SCHEMA_INVALID`, CE-014–016 `INVALID_GZIP`, CE-017–019 `INVALID_TRANSPORT`, CE-020 `INVALID_JSON`, and CE-021 `SIZE_LIMIT` in the canonical-input TypeScript tests. The Python report records exceptions, not stable per-case error-code fields; byte-for-byte reproduction of that report passed all 40 checks.
- PASS, draft separation: signed and draft fixtures reject in both opposite decoders for file and URL forms, including relabelled routes/fragment parameters; Studio import transport and the exactly-1-MiB canonical boundary pass.
- PASS, authority normal paths: generated addition, retirement, eight-key replacement with nine approvals, and the 32-transition maximum verify in the Python reference. Synthetic proof sorting, raw key order, commitments, and retained-key behavior match §4.1. Self-enrollment, wrong commitments, and missing acceptance proofs reject.
- PASS, retirement: a sequence-2 descendant signed by the retired founder fails `INVALID_AUTHORITY` in both implementations; its active successor succeeds. The original older snapshot still verifies under its original supplied history, including after the retirement test. This is received-history validation, not global revocation.
- PASS, prior content finding 2's exact inputs: credential-bearing mailto, missing address, and empty-domain cases now reject. The additional RFC failures are finding 5 above.
- PASS, prior content finding 3: all eight original runtime-disagreement inputs now reject as `unsafe-link/malformed` in both engines.
- PASS, prior content finding 4: comments/tags in inline and reference-image alt text return `raw-html` with exact source ranges and `keep-as-literal`.
- PASS, prior content finding 5's exact TAB, LF, and DEL probes now return `unsafe-link`; literal NUL remains finding 6.
- PASS, accepted-link resolution in the tested corpus: 5,031 comparison rows, 3,824 distinct inputs, and 773 distinct accepted hrefs gave zero differences in policy outcomes or accepted URL serialization across Bun, Chromium, and Chromium DOM anchors. The 1,334 prior HTML decisions also agreed. This is finite-corpus evidence, not proof over every possible string.
- PASS, prior content finding 1's original core path: draft create/read/write run only `checkSourceBudget`; publication preparation uses the injected compiler. `apps/web/src/studio/write.ts:33` supplies `workerCompiler()` to both the author service and Preview. `compileInProcess` remains an explicit non-browser/test adapter, with no production page caller found.

Informational, pre-scan coverage limitation, brief item 4: the pre-scan still admits inputs below 1 MiB that take longer than ten seconds. PROTOCOL §7 requires bounded processing; the tested browser Worker enforces that ceiling, so these measurements alone do not establish another application timeout defect. Define `N(n) = '*a '.repeat(n) + 'b' + ' a*'.repeat(n)` and `P = String.fromCharCode(96).repeat(3) + 'a' + String.fromCharCode(96) + '\n'`.

| Input | Bytes | Pre-scan | Observed compilation |
| --- | ---: | --- | --- |
| `N(6500)` | 39,001 | Rejects | Original nesting case now stops before parsing; covered by passing budget tests |
| `P + N(6500)` | 39,007 | Accepts; 0.666–0.883 ms | Five fresh processes: median 10,723 ms, range 10,537–11,212 ms, then `limit-exceeded` |
| `P + '\n> a\n' + 'b\n'.repeat(40000)` | 80,011 | Accepts; 5.349 ms | One process remained inside compilation at an external 35-second cutoff; no completed-result time claimed |

`budget.ts:216` treats the invalid backtick-info opener as a fence and skips the rest. CommonMark parses it as text. Measurements used Bun 1.4.4 on an Apple M4 Max, 14 logical CPUs, initial load average 7.31. The timed region includes the actual `compileMarkdown` call and consumes its result; profiling was separate. The CPU profile locates the work in micromark attention resolution, event splicing, and excluded-syntax parsing. These are observed local runtimes, not supported-device performance qualification or a proof of the worst possible input.

Timing procedure: Python called `subprocess.run(['bun','evidence-budget/probe.ts','invalidFence6500'], capture_output=True, text=True, timeout=35)` five times sequentially in fresh processes. The one slowest-input probe used `invalidFenceLazy40000` with the same 35-second subprocess timeout; Python raised `TimeoutExpired` and killed that child. `first-probes.log` retains its completed pre-scan output. `repeat-timing.log` retains all five completed measurements. The profiled run is excluded from the timing range.

PASS, browser containment: the actual Worker client and compiler, bundled with the application's Worker-safe entity-decoder resolution, compiled `# safe`. The 80,011-byte input returned `timed-out` at 10,005 ms while a 25-ms page timer fired 400 times, with maximum observed gap 30.3 ms. Explicit cancellation returned `AbortError`; all three Workers terminated, with no browser errors. This targeted Chromium check did not run the full Astro Studio journey or deployment CSP.

Remaining page-thread work: publication compilation is isolated, but Markdown analysis/rich parsing still runs synchronously in `packages/editor/src/state/session.ts:52`, `:152`, and `components/RichEditor.svelte:42`, through `markdown/unsupported.ts:94` and `markdown/adapter.ts:83`. Opening a draft invokes the analyzer before choosing its mode. One Chromium call to `findUnsupportedSyntax` for `'\x60x\x60 '.repeat(60000).trimEnd()` consumed 539.2 ms and delayed a queued zero-delay timer 539.4 ms, returning zero findings. This 239,999-byte input is below the source cap; no claim is made that its eventual HTML fits the node budget. This is an observed synchronous editor path, not another publication compiler or a demonstrated ten-second editor timeout violation.

Python/TypeScript draft differences, beyond the shared media-semantic omissions in finding 1:

| Input | TypeScript | Pinned Python `decode_draft` |
| --- | --- | --- |
| Wrong asset hash | `INVALID_HASH` | Accepts |
| Wrong claimed asset byteLength | `INVALID_ASSET` | Accepts |
| Duplicate asset; asset Base64url `AB`; February 30 timestamp | `SCHEMA_INVALID` | Accepts each; the pinned bare jsonschema install has no date-time checker registered |
| Padded URL payload or `#d=AB` | `INVALID_TRANSPORT` | Rejects with `SCHEMA_INVALID` |
| Repeated `d`; 24,001-byte URL payload; non-gzip file | `INVALID_TRANSPORT`; `SIZE_LIMIT`; `INVALID_GZIP` | Rejects each with generic `ValueError` |
| Signed fixture as draft; draft `v:2` | `SCHEMA_INVALID`; `UNSUPPORTED_VERSION` | Rejects each with `ValidationError` |

Commands/procedures, run from `E`:

```sh
bun test packages/protocol/test/draft.test.ts
bun test packages/protocol/test/transition.test.ts packages/protocol/test/proof-regressions.test.ts packages/protocol/test/conformance.test.ts
bun test packages/content/test/links.test.ts packages/content/test/findings.test.ts packages/content/test/policy.test.ts packages/content/test/validate.test.ts
bun test packages/content/test/budget.test.ts
bun test packages/core/test/compile.test.ts
bun run check:spec
zsh evidence-draft/reference-env.sh spec/scripts/check_contract_edges.py --report evidence-draft/contract-edges.json
cmp spec/contract-edge-validation.json evidence-draft/contract-edges.json
bun evidence-draft/differential.ts > evidence-draft/typescript.json
zsh evidence-draft/reference-env.sh evidence-draft/differential.py > evidence-draft/differential.json
bun evidence-authority/probe.ts
zsh evidence-authority/verify.sh "$REFERENCE_PYTHON"
"$REFERENCE_PYTHON" spec/conformance/reference.py check
CHROME_PATH="$REVIEW_CHROME" bun evidence-links/probe.ts
bun evidence-budget/probe.ts brackets33 unbounded
bun evidence-budget/probe.ts lazy2001 unbounded
bun evidence-budget/probe.ts mismatched1500 unbounded
bun evidence-budget/probe.ts invalidFence6500
CHROME_PATH="$REVIEW_CHROME" bun evidence-budget/worker-check.ts
CHROME_PATH="$REVIEW_CHROME" python3 evidence-page/within-20s.py bun evidence-page/chromium-editor-probe.ts detect
```

Results: draft tests 51/51; authority tests 35/35; focused content tests 196/196; source-budget tests 42/42; core compile tests 9/9; Python draft contract 40/40; Python cryptographic reference 121/121; specification checksums pass. Python 3.13.15 used the pinned cryptography 50.0.0/jsonschema 4.26.0. `REFERENCE_PYTHON` was `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/venv2/bin/python`. `REVIEW_CHROME` was `/Users/iam/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`, Chromium 153.0.8010.12. Browser runs used private local ports and closed their processes.

Omitted checks: full build/release gates, live passkeys/providers, draft import/preview journeys, mail-client handoff, share channels, production deployment, device/accessibility qualification, and other browser engines. All signing evidence here is synthetic software-key evidence. No claim of production unattended passkey capability is made. Specification validation was limited to checksums and the targeted reference checks because contracts/traceability were not changed.

Method: Type System Discipline prompted checks of constructed transition values at assembly, rather than assuming their TypeScript types establish validity. Explain the Number prompted separate scan/compile timings, a separate CPU profile, consumed results, and an actual page-timer check.

Retained evidence inventories were verified with `shasum -a 256 -c`. Each inventory hashes its scripts, logs, and result artifacts. These temporary local files supplement the reproducible inputs above.

| Inventory under `E` | SHA-256 of inventory |
| --- | --- |
| [evidence-draft/SHA256SUMS](/private/tmp/manifest-wave2-4b108f0/evidence-draft/SHA256SUMS) | `dacf62e9025cde9f0d0dafc6888693b8d447bf12dde06788342da459ca1a9e00` |
| [evidence-authority/SHA256SUMS](/private/tmp/manifest-wave2-4b108f0/evidence-authority/SHA256SUMS) | `b6a5b59fb407795bc744de1fae8989c2de964e0d932dadd7a93d95fae17333d9` |
| [evidence-links/SHA256SUMS](/private/tmp/manifest-wave2-4b108f0/evidence-links/SHA256SUMS) | `b0edba3172a424e6ceb2c53eb6d9f4cb51170495e7064ba58f7194e338704f78` |
| [evidence-budget/SHA256SUMS](/private/tmp/manifest-wave2-4b108f0/evidence-budget/SHA256SUMS) | `66cd3a8de5125d4385886ded5a089bbe60d8666e43f63af32724b3ce0b98f871` |
| [evidence-page/SHA256SUMS](/private/tmp/manifest-wave2-4b108f0/evidence-page/SHA256SUMS) | `3926b50906eb7ff77065e039b44142e039724fbdcfc6a3a6e5f636191c2cf1cd` |

Next action: the coordinator should assign the confirmed defects, preserve the passing fixture/history checks, and request review of the corrected candidate. In particular, do not close source-budget correctness or RFC mailto conformance on the present tests alone.
