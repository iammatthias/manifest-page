# Slice cntedt: MP-CNT-001 to 008, MP-EDT-001 to 012

Goal: give the coordinator exact coverage for the content and editor requirements, so the remaining feature-complete work can be driven from it.

Counts: done 0, untested 4, partial 14, missing 2, blocked-owner 0.

## Done rows

None. Every row has at least one clause with no implementation, or a clause whose only evidence is a package harness script that is not part of `bun run test` or `bun run test:e2e`.

## Probes run at this head (read-only, scripts in `S/cntedt/`)

- `cd packages/core && bun test S/cntedt/empty.test.ts`: a titled draft whose body is `''` or `'#\n'` prepares with `state: ready` and no diagnostics.
- `bun S/cntedt/roundtrip.ts` (from the audit root): 5 of the 47 compiling `fixtures/markdown` cases compile to different HTML after `normalizeMarkdown`. The meaning change is `link-formatted.json`. `[**bold** link](https://example.com)` becomes `**[bold](https://example.com)**[ link](https://example.com)`, which compiles to two anchors with `strong` outside the first. Three others (`break-soft`, `line-endings-mixed`, `paragraph`) turn soft breaks into spaces. In `link-normalized.json`, the fifth, the editor punycodes the host and the compiler percent-encodes it.
- `bun S/cntedt/codex.ts`: Codex content findings F2, F4, F5, F6, F7 and F8 all still reproduce. F9 and F10 are still rejected by the validator.

## Spec contradictions and amendment conflicts

- MP-CNT-007 says the mark is a 5x5 grid. `factory/amendments.md` replaces it with the hill mark. The amendment row says `apps/web/src/brand/hills.ts` holds the algorithm, but no `apps/web/src/brand/` exists. The algorithm is in `packages/brand/src/hills.ts`. The comment in `packages/reader/test/mark.test.ts` names the same stale path, so the amendment row needs its path corrected.
- `spec/conformance/fixtures/document.canonical.json` gives `# Fixture` the id `zine-title`. The compiler derives `zine-fixture` (`packages/content/test/compile.test.ts` patches the expectation). This is already on the trail Open list and still needs an owner decision.
- MP-CNT-003's table sets no content model for `code` or `a`, and requires an `ol start` that is a decimal integer from 1 to 2^53-1. `packages/content/src/policy.ts` makes `code` text-only and `a` phrasing-only, requires exactly one `code` in `pre`, and rejects `start="01"`. `packages/content/test/validate.test.ts` pins `ordered list start with leading zero` and `element inside code` as rejections (Codex F9, F10). No amendment covers these.
- MP-CNT-001 pins CommonMark semantics. `packages/content/test/reference.ts` declares deviation 6, which drops a single blank line inside a fenced block, and no amendment allows it (Codex F8).
- MP-CNT-002 and MP-EDT-003 exclude math. `packages/content/src/markdown/extensions.ts` turns off single-dollar math on purpose. MP-CNT-002 also excludes embeds and executable code, but CONTENT.md never says what syntax counts as either (Codex F6).
- MP-CNT-004 requires the platform URL parser. Bun and Chromium accept different `mailto://` inputs, so the same signed document validates differently by runtime (Codex F3). The spec gives no way to make acceptance deterministic.
- MP-CNT-001 keeps the original source bytes until a rich edit. MP-EDT-002 then lets normalization rewrite the whole document, so one rich keystroke changes the signed source and HTML of paragraphs the writer never touched, for example by turning soft breaks into spaces. The two are compatible as written, but the dialect never states this consequence.

## Owner-only items (none block a row by themselves)

- MP-CNT-006: manual accessibility review of the token combinations. The spec asks for it explicitly.
- MP-EDT-012: on-screen keyboard behaviour on a real iPhone in Safari. No WebKit browser is available here.
- MP-CNT-003: decide whether the stricter content models and the canonical `ol start` spelling become an amendment or get fixed.
- MP-CNT-002: decide which embed and executable-fence syntax counts as potential extension syntax.
- The `zine-title` heading-id fixture, as above.

## Code defects seen

- `packages/core/src/freeze.ts`: `freeze` never calls `hasVisibleContent`, so an edition with an empty body can be prepared and published (probe above).
- `packages/core/src/freeze.ts`: calls `compileMarkdown(draft.markdown, [])` and sets `assetHashes: []`, ignoring `draft.assetHashes`. `packages/core/src/workspace.ts` does pass the draft's assets, so the draft diagnostics and the prepared edition disagree on images.
- `apps/web/src/studio/compile.ts`: preview compiles with no assets, so any image yields `unresolved-media`.
- `packages/editor/src/preview/render.ts`: the allowlist does not match the compiler's output. It allows `code[class=language-*]`, but the compiler emits `data-language`. It requires `data-asset` to match `^asset:`, but the compiler emits a bare hash. Headings get no `id`. Preview therefore drops code languages, never resolves images, and gives `#zine-` anchors nothing to land on.
- `packages/editor/src/markdown/adapter.ts`: rich normalization splits one formatted link into two anchors (probe above). The editor parses with markdown-it while publishing compiles with micromark, and no test compares them.
- `packages/content/src/policy.ts`: the `mailto` branch returns before the credentials check and accepts `mailto:reader@` (Codex F2).
- `packages/content/src/markdown/compile.ts`: calls `normalizeUri` before `checkLink`, so TAB and newline in a destination become `%09` and `%0A` (F5). Raw HTML in image alt text gets no diagnostic (F4). A leading BOM shifts every range by one (F7, also `extensions.ts`).
- `packages/core/src/workspace.ts`: `draftDiagnostics` compiles on the main thread inside `draft.read` and `draft.write`, and `freeze` does the same inside `edition.prepare` (Codex F1). Only Studio Preview runs in the 10-second Worker (`apps/web/src/studio/preview.ts`).
- `apps/web/src/studio/publish.ts`: `recoveryFor` gives signed-but-uncommitted its own message and a retry that does not sign again, but `PHASE_STATUS['signed-uncommitted']` is `Failed`. There is no export action, the envelope is held only in memory, and no test drives the path (MP-CNT-008).
- `apps/web/src/studio/PublishDialog.svelte`: `outputFormat: 'url'` and `includeSource: false` are hard-coded, so a writer cannot pick a `.manifest` file or include the source before publishing.
- `packages/editor/scripts/check-journeys.ts` (25 checks) and `packages/reader/harness/journeys.ts` (10 checks) appear in no root script, so nothing runs them routinely. Many editor clauses rest only on them.
- `packages/reader/src/page/edition.ts`: the masthead shows only the short fingerprint, with the full id in a `title` attribute. The full fingerprint is in the footer `<details>`, so no accessible full-fingerprint control sits next to the mark (MP-CNT-007).
- No operation or UI turns a published edition into a new draft (MP-EDT-010). `draft.restore` in `spec/operations.json` takes an `undoToken`, so it is an undelete, not this.
