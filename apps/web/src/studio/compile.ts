// The one compile Worker client that Studio's author service and Preview share. Each compile runs
// in a fresh module Worker with the publishing compiler, so a hostile draft never blocks the page.
import type { Compile, CompileOutcome } from '@manifest/core';
import { COMPILE_DEADLINE_MS } from '@manifest/core';
import type { CompileRequest } from './compile-worker';

/**
 * A Compile that terminates its Worker when the result arrives, when the caller aborts, or at the
 * deadline. It settles on every path: compiled, timed-out, unavailable, or an AbortError rejection.
 */
export function workerCompiler(deadline: number = COMPILE_DEADLINE_MS): Compile {
  return (markdown, assets, signal) =>
    new Promise<CompileOutcome>((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException('Compile cancelled', 'AbortError'));
      let worker: Worker;
      try {
        worker = new Worker(new URL('./compile-worker.ts', import.meta.url), { type: 'module' });
      } catch {
        return resolve({ kind: 'unavailable' });
      }
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        worker.terminate();
        settle();
      };
      const onAbort = () => finish(() => reject(new DOMException('Compile cancelled', 'AbortError')));
      const timer = setTimeout(() => finish(() => resolve({ kind: 'timed-out' })), deadline);
      worker.addEventListener('message', (event: MessageEvent<CompileOutcome>) => finish(() => resolve(event.data)));
      worker.addEventListener('error', (event) => {
        event.preventDefault();
        finish(() => resolve({ kind: 'unavailable' }));
      });
      worker.addEventListener('messageerror', () => finish(() => resolve({ kind: 'unavailable' })));
      signal.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({ markdown, assets: [...assets] } satisfies CompileRequest);
    });
}
