/**
 * How the author service compiles Markdown (MP-CNT-001, PROTOCOL.md section 7). The host injects
 * the compiler. In a browser it runs in a Worker the host can terminate, so a hostile draft
 * never blocks the page. The service bounds every compile by the 10-second processing ceiling.
 */
import type { CompileResult } from '@manifest/content';
import { LIMITS } from '@manifest/protocol';
import { fail } from './envelope';

/** A finished compile, a compile stopped at its deadline, or a compiler that could not run. */
export type CompileOutcome =
  | { readonly kind: 'compiled'; readonly result: CompileResult }
  | { readonly kind: 'timed-out' }
  | { readonly kind: 'unavailable' };

/**
 * Compiles a draft. `assets` holds the hashes of the draft's imported AssetRecords. The host
 * stops the work when `signal` aborts, which the service does at the deadline.
 */
export type Compile = (markdown: string, assets: readonly string[], signal: AbortSignal) => Promise<CompileOutcome>;

export const COMPILE_DEADLINE_MS = LIMITS.bundleProcessingMilliseconds;

/** Runs `compile` until it settles or `deadline` passes, whichever is first. */
export async function compileWithin(compile: Compile, markdown: string, assets: readonly string[], deadline: number = COMPILE_DEADLINE_MS): Promise<CompileOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<CompileOutcome>((resolve) => {
    timer = setTimeout(() => {
      // Settle first: a compiler may reject synchronously when its signal aborts.
      resolve({ kind: 'timed-out' });
      controller.abort();
    }, deadline);
  });
  const compiled = compile(markdown, assets, controller.signal).catch((error: unknown) => {
    if (controller.signal.aborted) return { kind: 'timed-out' } as const;
    throw error;
  });
  try {
    return await Promise.race([compiled, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** The compile result, or the API error for a compile that did not finish. */
export async function compileDraft(compile: Compile, markdown: string, assets: readonly string[]): Promise<CompileResult> {
  const outcome = await compileWithin(compile, markdown, assets);
  switch (outcome.kind) {
    case 'compiled':
      return outcome.result;
    case 'timed-out':
      return fail('PROCESSING_LIMIT', `checking the draft took longer than ${COMPILE_DEADLINE_MS / 1000} seconds`, {
        fieldPath: '/markdown',
        diagnosticCode: 'compile-timeout',
        limitDetails: { resource: 'compile', measured: COMPILE_DEADLINE_MS, allowed: COMPILE_DEADLINE_MS, unit: 'milliseconds' },
      });
    case 'unavailable':
      return fail('INTERNAL_ERROR', 'the draft could not be checked in this browser', { diagnosticCode: 'compiler-unavailable', retryable: true });
  }
}
