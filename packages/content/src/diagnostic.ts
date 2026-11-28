/** 1-based line and column (UTF-16 code units), 0-based UTF-16 offset into the Markdown source. */
export type SourcePoint = { readonly line: number; readonly column: number; readonly offset: number };
export type SourceRange = { readonly start: SourcePoint; readonly end: SourcePoint };

/** Syntax outside manifest-markdown/1 that would change the author's intended semantics. */
export type UnsupportedConstruct =
  | 'table'
  | 'task-list'
  | 'strikethrough'
  | 'footnote'
  | 'math'
  | 'directive'
  | 'image-title'
  | 'nested-link';

export type DiagnosticCode =
  | 'raw-html'
  | 'unsupported-syntax'
  | 'unresolved-media'
  | 'unsafe-link'
  | 'invalid-value'
  | 'invalid-character'
  | 'limit-exceeded';

/**
 * The editor's next step: escape the syntax so the source keeps it as text, import the
 * image locally, or have the author change the source.
 */
export type DiagnosticAction = 'keep-as-literal' | 'import-local-media' | 'edit-source';

type Base = { readonly range: SourceRange; readonly message: string; readonly action: DiagnosticAction };

/** A blocking preparation diagnostic. Messages never quote author text or URLs. */
export type Diagnostic =
  | (Base & { readonly code: 'unsupported-syntax'; readonly construct: UnsupportedConstruct })
  | (Base & { readonly code: Exclude<DiagnosticCode, 'unsupported-syntax'> });
