import { checkSourceBudget, compileMarkdown, type Diagnostic as ContentDiagnostic } from '@manifest/content';
import { known } from './memo';
import type { SourceRange } from '../services';

export type UnsupportedKind =
  | 'raw-html'
  | 'table'
  | 'task-list'
  | 'strikethrough'
  | 'footnote'
  | 'math'
  | 'directive'
  | 'image-title'
  | 'nested-link'
  /** Too large or too complex to read in Write mode: the whole draft stays Markdown source. */
  | 'too-complex';

/** Source syntax outside manifest-markdown/1. Write mode shows it as literal text and never changes it. */
export interface UnsupportedSyntax {
  kind: UnsupportedKind;
  message: string;
  range: SourceRange;
  /** The compiler's finding, as the host's keep-as-literal rewrite takes it. */
  diagnostic: ContentDiagnostic;
}

const MESSAGES: Record<UnsupportedKind, string> = {
  'raw-html': 'Raw HTML is not supported. Remove it to publish.',
  table: 'Tables are not supported.',
  'task-list': 'Task list checkboxes are not supported.',
  strikethrough: 'Strikethrough is not supported.',
  footnote: 'Footnotes are not supported.',
  math: 'Math blocks are not supported.',
  directive: 'Directives are not supported.',
  'image-title': 'Image titles are not supported.',
  'nested-link': 'A link cannot contain another link.',
  'too-complex': 'Too complex for Writing. Use Markdown.',
};

/** The editor's range shape for a compiler range: UTF-16 offsets with 1-based positions. */
export function editorRange(range: ContentDiagnostic['range']): SourceRange {
  return {
    from: range.start.offset,
    to: range.end.offset,
    start: { line: range.start.line, column: range.start.column },
    end: { line: range.end.line, column: range.end.column },
  };
}

/** Every `asset:` hash the source names, so local images count as present when scanning syntax. */
export function referencedAssets(source: string): string[] {
  return [...source.matchAll(/asset:([A-Za-z0-9_-]{43})/g)].map((match) => match[1]!);
}

/**
 * The publishing compiler's diagnostics for a source, with every local image reference treated
 * as present. One engine decides what the dialect means for Write mode, findings and Preview.
 */
export function compilerDiagnostics(source: string): readonly ContentDiagnostic[] {
  const cached = known.get(source)?.diagnostics;
  if (cached) return cached;
  const refused = checkSourceBudget(source.replace(/^\uFEFF/, ''));
  if (refused) return known.add(source, { diagnostics: [refused], refused }).diagnostics!;
  const compiled = compileMarkdown(source, referencedAssets(source));
  return known.add(source, { diagnostics: compiled.ok ? [] : compiled.diagnostics, refused: null }).diagnostics!;
}

/**
 * Why Write mode must leave the whole source alone, or null: the pre-parse budget refused it, or
 * reading it took longer than the deadline. Such a source is never parsed on the page.
 */
export function refusal(source: string): ContentDiagnostic | null {
  compilerDiagnostics(source);
  return known.get(source)?.refused ?? null;
}

function kindOf(diagnostic: ContentDiagnostic): UnsupportedKind | null {
  if (diagnostic.code === 'raw-html') return 'raw-html';
  if (diagnostic.code === 'unsupported-syntax') return diagnostic.construct;
  return null;
}

/** The unsupported-syntax findings among compiler diagnostics. */
export function unsupportedIn(diagnostics: readonly ContentDiagnostic[]): UnsupportedSyntax[] {
  const found: UnsupportedSyntax[] = [];
  for (const diagnostic of diagnostics) {
    const kind = kindOf(diagnostic);
    if (kind !== null) found.push({ kind, message: MESSAGES[kind], range: editorRange(diagnostic.range), diagnostic });
  }
  return found;
}

/**
 * Finds syntax outside manifest-markdown/1 (MP-EDT-003, MP-ARC-013), as the publishing compiler
 * reports it. Text inside code spans and code blocks is ordinary code and is never reported.
 * Ranges are UTF-16 offsets into the original source, CRLF included.
 */
export function findUnsupportedSyntax(source: string): UnsupportedSyntax[] {
  const diagnostics = compilerDiagnostics(source);
  const refused = refusal(source);
  if (refused) return [{ kind: 'too-complex', message: MESSAGES['too-complex'], range: editorRange(refused.range), diagnostic: refused }];
  return unsupportedIn(diagnostics);
}
