import { compileMarkdown, type Diagnostic as ContentDiagnostic } from '@manifest/content';
import type { CompileResult, Diagnostic } from '../services';
import { editorRange } from '../markdown/unsupported';

export function editorDiagnostic(diagnostic: ContentDiagnostic): Diagnostic {
  return { code: diagnostic.code, severity: 'error', message: diagnostic.message, range: editorRange(diagnostic.range), action: diagnostic.action };
}

/**
 * Compiles a draft for Preview with the publishing compiler. Hosts run this in a Worker; it is
 * here so a host and the harness reshape the result one way.
 */
export function compileForPreview(markdown: string, assets: Iterable<string>): CompileResult {
  const compiled = compileMarkdown(markdown, assets);
  return compiled.ok
    ? { ok: true, nodes: compiled.nodes, diagnostics: [] }
    : { ok: false, diagnostics: compiled.diagnostics.map(editorDiagnostic) };
}
