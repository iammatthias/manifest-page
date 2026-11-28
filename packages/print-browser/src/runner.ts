/**
 * Where print jobs compute. In the browser a module Worker runs `runJob` (src/worker.ts); in
 * Bun and in tests the same function runs in process. Either way a job ends in exactly one
 * JobOutput, and a cancelled or timed-out job ends in an error output at once.
 *
 * The Worker is kept warm between jobs, so fonts are fetched and parsed once. Cancellation is
 * cooperative first (the engine checks a flag at its boundaries); if the Worker has not
 * answered 500 ms later it is terminated, and a new one serves the next job.
 */
import { PLOT_POLICY, PRINT_POLICY } from '@manifest/print';
import { apiError } from './errors';
import type { JobInput, JobOutput } from './job';

/** Runs one job. `onProgress` hears how many layout candidates of at most `total` are measured. */
export type JobRunner = (input: JobInput, signal: AbortSignal, onProgress?: (done: number, total: number) => void) => Promise<JobOutput>;

export const cancelled = (): JobOutput => ({ ok: false, error: apiError('CANCELLED', 'The print preparation was cancelled.') });

/** Fonts, measuring and composition together must finish within this, or the job stops. */
export const JOB_CEILING_MS = PRINT_POLICY.layoutDeadlineMs + 10_000;
/** A plot has its own 30-second deadline inside the engine; the Worker gets the same margin past it. */
export const PLOT_CEILING_MS = PLOT_POLICY.plotDeadlineMs + 10_000;

const ceilingFor = (input: JobInput, base: number) => (input.kind === 'plot' ? Math.max(base, PLOT_CEILING_MS) : base);

const overCeiling = (ms: number): JobOutput => ({
  ok: false,
  error: apiError('PROCESSING_LIMIT', 'Layout took too long. Try another format.', {
    diagnosticCode: 'PRINT_DEADLINE',
    resolution: 'try-smaller-format',
    limitDetails: { resource: 'printJob', measured: ms, allowed: ms, unit: 'milliseconds' },
  }),
});

export type ToPrintWorker = { type: 'run'; id: number; input: JobInput } | { type: 'cancel'; id: number };
export type FromPrintWorker = { type: 'done'; id: number; output: JobOutput } | { type: 'progress'; id: number; done: number; total: number };

/** The part of a DOM Worker the runner uses. */
export type PrintWorker = {
  postMessage(message: ToPrintWorker): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromPrintWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

export function workerRunner(createWorker: () => PrintWorker, ceilingMs = JOB_CEILING_MS): JobRunner {
  let idle: PrintWorker | null = null;
  let next = 1;
  return (input, signal, onProgress) =>
    new Promise<JobOutput>((resolve) => {
      if (signal.aborted) return resolve(cancelled());
      let worker: PrintWorker;
      try {
        worker = idle ?? createWorker();
      } catch {
        return resolve({ ok: false, error: apiError('INTERNAL_ERROR', 'Printing could not start. Reload the page.', { retryable: false, diagnosticCode: 'PRINT_HOST_UNSUPPORTED' }) });
      }
      idle = null;
      const id = next++;
      let settled = false;
      const retire = () => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      };
      const park = () => {
        worker.onmessage = null;
        worker.onerror = null;
        if (idle === null) idle = worker;
        else worker.terminate();
      };
      const finish = (output: JobOutput, keep: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (keep) park();
        else retire();
        resolve(output);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(cancelled());
        // The caller has its answer. The Worker gets 500 ms to stop at a boundary before it is replaced.
        worker.postMessage({ type: 'cancel', id });
        const backstop = setTimeout(retire, PRINT_POLICY.cancelAckMs);
        worker.onmessage = ({ data }) => {
          if (data.id !== id || data.type !== 'done') return;
          clearTimeout(backstop);
          park();
        };
      };
      const ceiling = ceilingFor(input, ceilingMs);
      const timer = setTimeout(() => finish(overCeiling(ceiling), false), ceiling);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onerror = () => finish({ ok: false, error: apiError('INTERNAL_ERROR', 'Layout stopped. Try again.', { diagnosticCode: 'PRINT_WORKER_FAILED' }) }, false);
      worker.onmessage = ({ data }) => {
        if (data.id !== id) return;
        if (data.type === 'progress') onProgress?.(data.done, data.total);
        else finish(data.output, true);
      };
      worker.postMessage({ type: 'run', id, input });
    });
}
