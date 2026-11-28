/**
 * The verification run itself, on whichever thread does it: the Worker (worker.ts) or, where no
 * Worker can start, the page, which imports this module only then. Every link and file goes to the
 * one format's verifier (verify-link.ts), which refuses any other format as UNSUPPORTED_VERSION.
 */
import type { ReaderSource } from './source';
import { plainError, unfinished, type FormatRun, type PlainOutcome, type RunOptions, type VerificationResult, type VerifierScope } from './verification';
import { verifyLinkSource } from './verify-link';

/** Runs the verifier with a fresh content policy and returns the result as plain data. */
export async function runVerification(source: ReaderSource, options: RunOptions): Promise<VerificationResult> {
  let run: FormatRun;
  try {
    run = await verifyLinkSource(source, options);
  } catch {
    // The verifier returns protocol failures; anything thrown is an unexpected platform failure.
    return unfinished();
  }
  const { outcome } = run;
  const plain: PlainOutcome = outcome.status === 'verified' || outcome.status === 'expired' ? outcome : { ...outcome, error: plainError(outcome.error) };
  return { outcome: plain, documents: run.documents, assets: run.assets };
}

/** The Worker side: answers one `verify` request. */
export function serveVerifier(scope: VerifierScope) {
  scope.onmessage = ({ data }) => {
    const options = { profile: data.profile, now: data.now, processingMilliseconds: data.processingMilliseconds };
    void runVerification(data.source, options).then((result) => scope.postMessage({ type: 'result', result }));
  };
}
