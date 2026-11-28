// The framework-free core. The Svelte component is exported separately as
// `@manifest/editor/Workspace.svelte`, so packages without Svelte can import this entry.
export type * from './services';
export type { CornerNote, DraftPublication, ImageHost, ImageOutcome, RenderEdition, SavedDraft, SaveWord, WorkspaceProps } from './workspace';
export { saveWord } from './workspace';
export { normalizeMarkdown, parseMarkdown, serializeMarkdown } from './markdown/adapter';
export { ANALYSIS_DEADLINE_MS, inlineAnalysis, isPrepared, prepareSource, workerAnalysis } from './markdown/analysis';
export { findUnsupportedSyntax, type UnsupportedKind, type UnsupportedSyntax } from './markdown/unsupported';
export { isAllowedHref, normalizeAddress } from './markdown/schema';
export { compileForPreview, editorDiagnostic } from './preview/compile';
export { Autosave, QUIET_INTERVAL_MS, type SaveState, type Scheduler } from './state/autosave';
export type { EditKind, EditMode, EditorSelection } from './state/history';
export { transitionMode, visibleMode, type Mode, type ModeState } from './state/mode';
export { DraftSession, type SessionState } from './state/session';
