// Preview over the shared compile Worker client, reshaped into the editor's types by the editor.
import type { Compile } from '@manifest/core';
import { editorDiagnostic, type CompileResult, type PreviewService } from '@manifest/editor';

const failure = (code: string, message: string): CompileResult => ({ ok: false, diagnostics: [{ code, severity: 'error', message }] });

const TOO_SLOW = failure(
  'limit-exceeded',
  'Preview took too long. Remove some nested formatting, then try again.',
);
const BROKEN = failure('preview-unavailable', 'Preview could not start. Reload Studio.');

/** Preview compiles with the open draft's asset hashes, read when each compile starts. */
export const workerPreview = (compile: Compile, draftAssets: () => Promise<readonly string[]>): PreviewService => ({
  async compile(markdown, signal) {
    const outcome = await compile(markdown, await draftAssets(), signal);
    switch (outcome.kind) {
      case 'compiled': {
        const { result } = outcome;
        return result.ok
          ? { ok: true, nodes: result.nodes, diagnostics: [] }
          : { ok: false, diagnostics: result.diagnostics.map(editorDiagnostic) };
      }
      case 'timed-out':
        return TOO_SLOW;
      case 'unavailable':
        return BROKEN;
    }
  },
});
