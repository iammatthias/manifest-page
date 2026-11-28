# Slice agt: MP-AGT-001..007, MP-ACT-001..014

Repository audited: /Users/iam/Developer/manifest-page-worktrees/audit (read only). Validation: `bun merge.ts check-agt.tsv rows-agt.tsv && bun factory/coverage.ts check-agt.tsv` exits 0 with no error for these ids.

## Done rows

None. No row in this slice has every clause implemented and tested.

## What exists

- `apps/web/src/layouts/Shell.astro` adds `is-agentic-site-type=app`, `lang="en"`, canonical and description to every page. No test asserts any of them. The only public pages are `/`, `/read` and the local `/brand`.
- `apps/web/src/surfaces.ts` allow-lists `/docs`, `/docs/format`, `/docs/sdk`, `/docs/agents`, `/about`, `/privacy`, `/contact`, `/llms.txt`, `/sitemap.xml`, `/robots.txt`, `/library`, `/draft` and `/schemas/v1/*`. None of them has a page or file, so they fall through to the Astro 404.
- `packages/core/src/service.ts` implements 14 operations, from `publisher.read` to `bundle.inspect`. `system.describe`, `publisher.create`, credential management, `catalog.prepare` and `catalog.publish` are absent, although `spec/operations.json` defines them.
- Publisher founding is browser-only, in `apps/web/src/studio/passkey.ts` and `setup.ts`. It is tested only with Chromium's virtual authenticator (`tests/e2e/studio-enroll.ts`).
- RSS: defaults to off and is carried into the signed publication record (`packages/core/src/freeze.ts`). The only tests use `rssEnabled: false`.
- There is no browser bridge, no CLI package (`packages/cli` does not exist), no agent provider adapter and no is-agentic scan record.

## Spec contradictions and tensions

- `spec/HUMAN-AGENTS.md` "Current dependency state" says the unattended production-provider dependency is unresolved and that no unattended runtime is validated. MP-ACT-003 and MP-ACT-014 require that profile before the feature-complete claim. As written, feature complete cannot be reached until a provider is qualified, or the owner makes a versioned protocol decision, which the same section describes.
- The v1 WebAuthn profile requires the UP and UV flags (`spec/HUMAN-AGENTS.md`, "Current dependency state"). An unattended ceremony with no human may be unable to produce a genuine UV, so MP-ACT-003 may conflict with the v1 signature profile of MP-PRO/PROTOCOL.md.
- MP-ACT-002 says the workflow "generates a new user handle". `factory/amendments.md` (row 5) fixes the handle as 8 bytes of creation time plus 24 random bytes, where `spec/PROTOCOL.md` §3.1 gives 32 random bytes. The amendment governs. An agent registration path must use the amended layout.
- MP-ACT-012 makes RSS default-off core and RSS feed generation a separately installed optional extension (`spec/RSS-EXTENSION.md`). Only the default-off and setting semantics are core here.
- MP-ACT-011: A4/A3 print composition is core (MP-PRT-001..028 all have `release_scope` core). Only printer PDF and plotter SVG export are optional (GX1/GX2). Agent print parity is therefore a core gap. `packages/print` is empty.
- Role routing in `AGENTS.md` is superseded by `factory/amendments.md` row 3. This does not affect this slice.

## Requirements that need the owner

- MP-ACT-003, MP-ACT-014: need a qualified production unattended credential provider on a named, pinned runtime, plus independent review. The spec says no such provider is validated, and Passless is only a research candidate.
- MP-ACT-001, MP-ACT-002, MP-ACT-004, MP-ACT-006, MP-ACT-007, MP-ACT-010, MP-AGT-005, MP-AGT-007: these need a real provider or approver ceremony (MP-Q037 step 3 and MP-Q038 preconditions). Virtual authenticators are excluded.
- MP-AGT-001, MP-AGT-003, MP-AGT-004: MP-Q019 needs a deployed public candidate URL.
- MP-Q039 also requires both real-provider profiles. It covers MP-ACT-008, 009, 011 and 012 as well, but their missing code is not provider-specific, so `owner_only` is left empty on those rows.
- MP-ACT-005: any non-browser provider adapter must be qualified before it is enabled in production.
- MP-AGT-006, MP-ACT-013: need an authorized is-agentic scan of a deployed staging or production build. Deploying needs owner authorization (`factory/trail.md`, Release row).

Each of these still has code and test work to do first, such as the docs, `system.describe`, the bridge and a provider adapter interface. So none of them is `blocked-owner` yet.

## Validator

`factory/coverage.ts` checks that each evidence `path::name` substring exists in its file, so every name listed here is literal.

## Defects seen

- `apps/web/src/surfaces.ts`: 12 reader routes are allow-listed with no page behind them, from `/docs*` and `/llms.txt` to `/sitemap.xml` and `/robots.txt`. Requests reach Astro and get its default 404 instead of a helpful one. This is harmless today, but the route list implies pages that are not there.
- `packages/core/src/review.ts`: `ReviewSummary` has no snapshot or commitment hash, so the approval view cannot show the "full commitment binding" that MP-ACT-004 requires.
- `packages/adapters-browser/src/storage/local-data.ts` (`receipt`): it does not record the adapter or provider version, the credential owner or the approval mode, all of which MP-ACT-010 requires in local evidence.
- `apps/web/src/studio/passkey.ts` and `setup.ts`: founding calls `store.commitFoundedPublisher` from the page, outside `AuthorService`. Humans and agents therefore cannot share one `publisher.create` service (MP-ACT-006).
- `packages/editor/scripts/check-journeys.ts` and `packages/reader/harness/journeys.ts` are not wired into the root `test`/`test:e2e`, so the keyboard and focus checks they hold do not run in CI.
- Checked and cleared: `edition.publish` re-checks the URL size limit at publish time. `packages/core/test/prepare.test.ts` "a draft too large for a URL points to file export…" covers this. `publish.ts` builds the store commit only from the frozen preparation (`commitOf`), so the trail's Open item that `commitPublication` does not compare its input looks addressed by construction. No test feeds it an altered commitment directly.
- `apps/web/src/studio/SettingsDialog.svelte` passes `rssEnabled` through unchanged and has no control for it.
