// Services the host injects. The editor never reaches storage, the compiler or assets directly.

export type DraftId = string & { readonly __brand: 'DraftId' };
/** The local draft revision. A save names the revision it expects to replace (MP-ARC-010). */
export type Revision = number & { readonly __brand: 'Revision' };

export interface Draft {
  id: DraftId;
  title: string;
  /** Source bytes. Preserved exactly until a rich edit changes the document (MP-ARC-014). */
  markdown: string;
  revision: Revision;
}

export interface DraftSummary {
  id: DraftId;
  title: string;
  /** A short plain-text opening of the body for the grid. */
  excerpt: string;
}

export type SaveResult =
  | { kind: 'saved'; revision: Revision }
  /** Another writer advanced the draft. `current` is the stored version, untouched. */
  | { kind: 'conflict'; current: Draft }
  | { kind: 'failed'; message: string };

export interface DraftContent {
  title: string;
  markdown: string;
}

export interface DraftService {
  load(id: DraftId): Promise<Draft>;
  /** Compare-and-set: stores `draft` only when the stored revision equals `expectedRevision`. */
  save(id: DraftId, content: DraftContent, expectedRevision: Revision): Promise<SaveResult>;
  create(content: DraftContent): Promise<Draft>;
  list(): Promise<DraftSummary[]>;
}

/** 1-based line and column; columns count UTF-16 code units. */
export interface SourcePosition {
  line: number;
  column: number;
}

/** A span of the Markdown source as UTF-16 offsets, with the matching positions. */
export interface SourceRange {
  from: number;
  to: number;
  start: SourcePosition;
  end: SourcePosition;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  range?: SourceRange;
  /** The compiler's suggested next step, when it has one. */
  action?: 'keep-as-literal' | 'import-local-media' | 'edit-source';
}

/**
 * Compiled, policy-checked content as data, exactly as the compiler gives it. The host's renderer
 * (the reader's, @manifest/reader/render) builds DOM from it, never by parsing HTML.
 */
export type InertNode = import('@manifest/content').InertNode;

export type CompileResult =
  | { ok: true; nodes: readonly InertNode[]; diagnostics: readonly Diagnostic[] }
  | { ok: false; diagnostics: readonly Diagnostic[] };

export interface PreviewService {
  compile(markdown: string, signal: AbortSignal): Promise<CompileResult>;
}

/** Resolves an `asset:` reference to a verified local Blob URL, or undefined when not on this device. */
export interface AssetResolver {
  resolve(reference: string): string | undefined;
  /** The image's own size in pixels, so its place is reserved before it decodes. */
  size?(reference: string): { width: number; height: number } | undefined;
  /**
   * The image drawn in its treatment (a canvas, DESIGN.md section 25), unthemed: ink on the plain
   * ground. Null for a photo, which the editor shows as an image element.
   */
  draw?(reference: string, alt: string): HTMLElement | null;
  /**
   * An image whose address is on another site (DESIGN.md MP2-172): the host fetches it once and
   * answers with the `asset:` reference to use instead, or the one short line saying why not.
   */
  external?(url: string): Promise<{ src: string } | { refused: string }>;
  /** The ways the image can be shown and what each costs, for the image tool; null when there is no choice. */
  choices?(reference: string, content: { title: string; markdown: string }): Promise<ImageChoices | null>;
}

/** One step of a choice's size parameter. `size` is the cost already written ("2.8 KB"). */
export interface ImageStep {
  label: string;
  src: string;
  bytes: number;
  size: string;
  selected: boolean;
  /** The limit this step pushes the entry past, in one or two words, or null. */
  over: string | null;
  /** It cannot be used at all (over the image limit); its size still shows. */
  disabled: boolean;
}

/** One treatment, at the step it would use, and its other steps. */
export interface ImageChoice extends ImageStep {
  id: string;
  steps: ImageStep[];
}

/** The image tool's strip: the choices smallest first, and the entry's numbers against its limits. */
export interface ImageChoices {
  choices: ImageChoice[];
  boundaries: { label: string; value: string; over: boolean }[];
}

/** A named ground, or the ground's own colour matching #[0-9A-F]{6} (MP-CNT-006 as widened by DESIGN.md section 28). */
export type Palette = 'paper' | 'night' | 'newsprint' | 'wheat' | 'sage' | 'mist' | 'clay' | 'dusk' | 'deep' | 'ember' | `#${string}`;
export type Typeface = 'serif' | 'sans' | 'mono' | 'display' | 'book' | 'gazette';
export type Layout = 'column' | 'folio' | 'broadsheet' | 'margin' | 'cover' | 'chapbook' | 'card' | 'letter';

/** Publication branding for the sheet. `accent` matches #[0-9A-F]{6}. */
export interface Branding {
  palette: Palette;
  typeface: Typeface;
  layout: Layout;
  accent: string;
}

/**
 * What an HTML conversion left out, by kind, for the paste summary. The same shape as
 * `@manifest/content`'s `DroppedKind` and `PasteConversion`, so the host passes its functions in.
 */
export type DroppedKind = 'active-content' | 'form-control' | 'remote-media' | 'unsafe-link' | 'table-layout';

export interface DroppedContent {
  readonly kind: DroppedKind;
  readonly count: number;
}

/** Clipboard HTML as dialect Markdown, with what was left out. */
export interface HtmlConversion {
  readonly markdown: string;
  readonly dropped: readonly DroppedContent[];
}

/**
 * Content conversions the host provides from `@manifest/content` (`htmlToMarkdown` and
 * `keepAsLiteral`). The editor never converts HTML or rewrites findings on its own.
 */
export interface ConversionService {
  /** Parses HTML as inert input and converts it to supported Markdown. */
  htmlToMarkdown(html: string): HtmlConversion;
  /**
   * Escapes the syntax a finding names so the source keeps it as text. `diagnostic` is the
   * compiler's own finding for `source`. Returns the whole new source.
   */
  keepAsLiteral(source: string, diagnostic: CompilerDiagnostic): string;
}

/** A finding exactly as `compileMarkdown` reports it. */
export type CompilerDiagnostic = import('@manifest/content').Diagnostic;

export interface InsertedImage {
  /** `asset:` followed by the full asset hash. */
  src: string;
  alt: string;
}

/** A leaf's place in the source, as plain data (see `SourceSpan` in markdown/parse.ts). */
export interface SourceSpanData {
  pos: number;
  size: number;
  from: number;
  to: number;
  exact: boolean;
}

/**
 * A source read off the page thread: the compiler's findings, whether Write mode must leave the
 * whole source alone (`refused`), and the document as ProseMirror JSON with its leaf spans.
 */
export type AnalysisOutcome =
  | {
      kind: 'read';
      diagnostics: readonly CompilerDiagnostic[];
      refused: CompilerDiagnostic | null;
      doc: unknown;
      spans: readonly SourceSpanData[];
    }
  /** Reading took longer than the deadline; the Worker was stopped. */
  | { kind: 'timed-out' }
  /** The Worker failed while reading (it ran out of stack on some inputs). */
  | { kind: 'failed' }
  /** No Worker could start. The engine then reads on the page, as before. */
  | { kind: 'unavailable' };

/**
 * Reads Markdown in a Worker the host starts (PROTOCOL.md section 7: long operations run in a
 * cancellable worker). The engine provides the Worker module and a client, `workerAnalysis`;
 * the host only constructs the Worker, so it is served from its own origin under the CSP.
 */
export interface AnalysisService {
  analyze(markdown: string, signal: AbortSignal): Promise<AnalysisOutcome>;
}
