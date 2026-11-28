// Runs inside the compile Worker: compiles one draft with the publishing compiler. The page
// terminates the Worker at the deadline, because parsing hostile Markdown can take far longer.
import { compileMarkdown } from '@manifest/content';
import type { CompileOutcome } from '@manifest/core';

export type CompileRequest = { markdown: string; assets: string[] };

self.addEventListener('message', ({ data }: MessageEvent<CompileRequest>) => {
  const outcome: CompileOutcome = { kind: 'compiled', result: compileMarkdown(data.markdown, data.assets) };
  postMessage(outcome);
});
