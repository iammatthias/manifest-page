# Conformance review brief: packages/content

Goal: the owner is building manifest.page to the specification in `spec/`, as amended by `factory/amendments.md`. `packages/content` compiles the manifest-markdown/1 dialect to the frozen inert HTML form and checks received HTML against the content profile before a reader displays it. This review checks that the package matches the written specification. It is a correctness review of the owner's own code. Do not edit source files. Write the report to `factory/reviews/codex-content-conformance.md`, under 200 lines.

Review branch `main` as it stands. Other agents are working in `/Users/iam/Developer/manifest-page-worktrees/`; leave that directory alone. Do not use ports 8787 or 4321.

Contract: `spec/CONTENT.md` (MP-CNT-001 to MP-CNT-007), `spec/PROTOCOL.md` section 10, `spec/ARCHITECTURE.md` MP-ARC-013 to MP-ARC-015, `spec/policy.json` (`html`, `branding`, `limits`), and the fixture `spec/conformance/fixtures/document.canonical.json`.

## Part 1: the content profile

1. Walk MP-CNT-003's tag list, the per-element attribute table, and the structural rules. For each rule, name where `packages/content/src/policy.ts` and `validate.ts` implement it, or state that it is missing.
2. Walk MP-CNT-004's link rules the same way.
3. Check agreement between the validator and a browser. `validateInertHtml` returns a data tree that a renderer turns into DOM with createElement and setAttribute. For a broad set of HTML inputs (case variations, entities, unusual whitespace, unclosed and misnested tags, foreign-namespace elements, comments, duplicate attributes), confirm that every input the validator accepts produces a tree equal to what a browser's own fragment parser builds from the same bytes, and that every accepted link value resolves to the same URL in the platform URL parser as the validator assumed. A headless Chromium is at `~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`. List every input where they differ.
4. Check each budget in `spec/policy.json` at its limit and one past it.

## Part 2: the compiler

5. Confirm that every construct MP-CNT-001 lists compiles, and that every excluded construct in MP-CNT-002 produces a diagnostic with a source range and is never silently dropped or altered.
6. Confirm that every output of `compileMarkdown` is accepted by `validateInertHtml`. Generate a large varied set of Markdown inputs to check this.
7. The implementer reported that the Markdown library's running time grows quadratically for deeply nested input (for example 20,000 nested emphasis markers). Measure it, and state what input size bound or time limit the caller needs so that draft preview stays within the 10-second processing limit in policy.json.
8. The implementer derives heading ids from heading text. The fixture document has `id="zine-title"` for a heading whose source is `# Fixture`. State whether any rule in `spec/` determines heading ids, and whether text-derived ids conflict with anything.

## Part 3: branding

9. Check `defaultBranding` against MP-CNT-007's first paragraph by computing two vectors independently, and check `accentUsage` against the 4.5:1 rule in MP-CNT-006.

## Report format

For each problem: severity, file and line, the input that shows it with the observed output, and the specification clause. One line for each item checked and found correct. State what you could not check.
