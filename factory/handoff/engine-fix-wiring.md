# Wiring the editor engine fixes into the components

Branch `task/engine-fix`, final commit 1a727c2 (base 57bdd24). It fixes Codex's nine editor findings (`factory/reviews/codex-editor-conformance.md`) in the engine. Two typing fixes from it are already on `main` by cherry-pick (a1ef24a, 2effb32). The rest must be merged after the Studio sign-off branch lands, then wired. Until wired, opening a large or pathological draft still parses on the page thread.

Expect a conflict in `packages/editor/src/rich/plugins.ts` (`handlePaste`): the Studio rebuild added Markdown paste and mark input rules there. Its `pasteFromMarkdown` must pass its fragment through `withoutRemoteImages` and `withRemoteMedia`, and long text should use the same read-first path as HTML (`REMEMBER_LENGTH`, `prepareSource`).

Component changes the engine worker listed:

1. `packages/editor/package.json` exports: add `"./analysis-worker": "./src/markdown/analysis-worker.ts"`.
2. `src/workspace.ts` `WorkspaceProps`: add `analysis?: AnalysisService` (type from `./services`).
3. `Workspace.svelte`: destructure `analysis`; build `options = { ...(scheduler ? { scheduler } : {}), ...(analysis ? { analysis } : {}) }`; open drafts with `await DraftSession.open(draft, drafts, options)` (dispose it if a newer load superseded it), including for new drafts; import files with `readMarkdownImportOffPage(text, name, analysis, signal)`; pass `{analysis}` to the rich editor; optionally show `shown.reading`.
4. Rich editor component: prop `analysis`, passed as `analysis: () => analysis` into `richPlugins`; restore selection with `selectionInDoc(doc, mapped)`; read it with `editorSelectionOf(state.selection)` (both from `../rich/selection`).
5. Source editor component: `readSourceSelection(textarea)` and `writeSourceSelection(textarea, mapped)` from `../source/selection`.
6. Studio and the harness: build the service with `workerAnalysis(() => new Worker(new URL('@manifest/editor/analysis-worker', import.meta.url), { type: 'module' }))` and pass it as `analysis`. The Worker build needs the entity decoder without the DOM (Studio's `entityDecoderWithoutDom` worker plugin or the `worker` resolve condition); the harness vite config needs `worker: { format: 'es' }`.
7. A `too-complex` finding has action `edit-source`; show its message as written, with no Keep as text.

New strings from the engine (cut per design rule 9 if they read long): "This draft is too complex to show in Write mode. Edit it in Markdown source." and two siblings for too slow and unreadable.

Still over the 50 ms target after wiring, per the worker's benchmark: every keystroke in a 100 KB paragraph made of about 50,000 code spans (105 to 130 ms); drawing or pasting a 1 MiB draft (51 to 186 ms, mostly the editor view creating about 5,000 blocks). Rerun `bun packages/editor/scripts/bench/bench.ts` after wiring.
