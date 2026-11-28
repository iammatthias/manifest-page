/**
 * One verification run as plain structured data, so it can cross a Worker boundary (PROTOCOL.md
 * section 7: long operations run in a worker with cancellation). The run is the same in-process
 * and in the Worker: the protocol's inspectLink under this package's content policy, then the
 * policy's memory of validated trees and checked asset bytes (run.ts, verify-link.ts). ProtocolError
 * instances travel as plain fields. The run ends in the Opened shape, which is all the page reads.
 * This module holds no verifier, so the page loads one only when it has to check on its own thread.
 *
 * The page side starts a fresh Worker per run and terminates it at the processing ceiling or on
 * cancellation. Termination is the only interrupt for synchronous work.
 */
import {
  LIMITS,
  ProtocolError,
  type Digest,
  type ErrorCode,
  type FieldPath,
  type Resolution,
  type VerifierProfile,
} from '@manifest/protocol';
import type { InertNode } from '@manifest/content/reader';
import type { Opened } from './opened';
import type { VerifiedAsset, VerifiedContent } from './policy';
import type { ReaderSource } from './source';

export type PlainError = { code: ErrorCode; message: string; fieldPath: FieldPath | null; resolution: Resolution };

/** How a run ended. `E` is the error form: plain across the Worker boundary, a ProtocolError after. */
export type Outcome<E = ProtocolError> =
  /** Nothing in the link may be shown or kept. */
  | { status: 'rejected'; error: E }
  /** Signed correctly, but the content failed the inert policy; nothing of it is rendered. */
  | { status: 'content-rejected'; error: E; opened: Opened }
  | { status: 'verified'; opened: Opened }
  /** Valid in every way, but the entry's own expiresAt has passed (MP2-156). Nothing of the entry comes with it. */
  | { status: 'expired'; expiresAt: string };

/** An Outcome whose errors are plain fields. */
export type PlainOutcome = Outcome<PlainError>;

/** Everything a run produces, as structured-clonable data. */
export type VerificationResult = {
  outcome: PlainOutcome;
  documents: Map<Digest, readonly InertNode[]>;
  assets: Map<Digest, VerifiedAsset>;
};

export type RunOptions = {
  profile: VerifierProfile;
  /** The reader's clock, epoch milliseconds, read once where the run starts. The verifiers read no clock. */
  now: number;
  signal?: AbortSignal | undefined;
  processingMilliseconds?: number | undefined;
};

/** A run before its errors are made plain. */
export type FormatRun = { outcome: Outcome; documents: Map<Digest, readonly InertNode[]>; assets: Map<Digest, VerifiedAsset> };

export const plainError = (error: ProtocolError): PlainError => ({
  code: error.code,
  message: error.message,
  fieldPath: error.fieldPath,
  resolution: error.resolution,
});

export const protocolError = ({ code, message, fieldPath, resolution }: PlainError) =>
  new ProtocolError(code, message, fieldPath === null ? { resolution } : { fieldPath, resolution });

const rejected = (error: ProtocolError): VerificationResult => ({ outcome: { status: 'rejected', error: plainError(error) }, documents: new Map(), assets: new Map() });

export const unfinished = () => rejected(new ProtocolError('PROCESSING_LIMIT', 'the reader could not finish checking this edition'));
const limitReached = () => rejected(new ProtocolError('PROCESSING_LIMIT', 'bundle validation was cancelled or exceeded 10 seconds'));

/** The Outcome and policy memory a run's plain result stands for. */
export function restore(result: VerificationResult): { outcome: Outcome; content: VerifiedContent } {
  const { outcome, documents, assets } = result;
  return {
    outcome: outcome.status === 'verified' || outcome.status === 'expired' ? outcome : { ...outcome, error: protocolError(outcome.error) },
    content: { document: (hash) => documents.get(hash), asset: (hash) => assets.get(hash) },
  };
}

// ---- The Worker boundary ----

export type ToVerifier = { type: 'verify'; source: ReaderSource; profile: VerifierProfile; now: number; processingMilliseconds: number };

export type FromVerifier = { type: 'result'; result: VerificationResult };

/** The part of a module Worker the page uses. A DOM `Worker` satisfies it. */
export type VerifierWorker = {
  postMessage(message: ToVerifier): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromVerifier>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

/** Starts a fresh Worker on this package's `src/worker.ts`; each run gets its own, since a terminated Worker cannot be reused. */
export type CreateVerifierWorker = () => VerifierWorker;

/** The Worker's global scope as the verifier entry uses it. */
export type VerifierScope = {
  postMessage(message: FromVerifier): void;
  onmessage: ((event: MessageEvent<ToVerifier>) => void) | null;
};

/**
 * The page side: runs one verification in a fresh Worker and terminates it when the result
 * arrives, at the processing ceiling, on cancellation, or on a Worker error.
 */
export function verifyInWorker(createWorker: CreateVerifierWorker, source: ReaderSource, options: RunOptions): Promise<VerificationResult> {
  const ceiling = Math.max(0, Math.min(options.processingMilliseconds ?? LIMITS.bundleProcessingMilliseconds, LIMITS.bundleProcessingMilliseconds));
  return new Promise((resolve) => {
    let worker: VerifierWorker;
    try {
      worker = createWorker();
    } catch {
      resolve(unfinished());
      return;
    }
    let done = false;
    const finish = (result: VerificationResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
      worker.onerror = null;
      worker.onmessage = null;
      worker.terminate();
      resolve(result);
    };
    const cancel = () => finish(limitReached());
    const timer = setTimeout(cancel, ceiling);
    if (options.signal?.aborted) return cancel();
    options.signal?.addEventListener('abort', cancel, { once: true });

    worker.onerror = () => finish(unfinished());
    worker.onmessage = ({ data }) => finish(data.result);
    worker.postMessage({ type: 'verify', source, profile: options.profile, now: options.now, processingMilliseconds: ceiling });
  });
}
