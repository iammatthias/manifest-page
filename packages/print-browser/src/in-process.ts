/** The in-process job runner, for Bun, tests and agents without a browser Worker. */
import { runJob, type JobOptions, type JobOutput } from './job';
import { cancelled, type JobRunner } from './runner';

/** Runs jobs on this thread. The engine yields between blocks, so an abort lands at its next boundary. */
export function inProcessRunner(options: Omit<JobOptions, 'signal'>): JobRunner {
  return async (input, signal, onProgress) => {
    if (signal.aborted) return cancelled();
    const abort = new Promise<JobOutput>((resolve) => signal.addEventListener('abort', () => resolve(cancelled()), { once: true }));
    return Promise.race([runJob(input, { ...options, signal, ...(onProgress ? { onProgress } : {}) }), abort]);
  };
}
