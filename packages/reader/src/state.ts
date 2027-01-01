/**
 * The reader view state machine. Every view the page can show is one of these states, and
 * content reaches the DOM only from `verified`, which exists only after the source's own verifier
 * returned a verified result under this package's content policy (MP-RDR-002, MP-PRO-070 step 10,
 * MP2-127).
 *
 *   empty ──open──▶ verifying ──▶ verified
 *                         │    ├──▶ content-rejected
 *                         │    ├──▶ expired
 *                         │    └──▶ render-failed (building the page threw)
 *                         └───────▶ rejected
 *
 * A link carries one entry, and the page shows that entry or refuses.
 */
import { ProtocolError, type Digest, type EditionRecord, type VerifierProfile } from '@manifest/protocol';
import { publicationEntry, type Configuration, type Listing, type Opened } from './opened';
import type { VerifiedContent } from './policy';
import { standsAlone } from './standalone';
import { payloadOf, type ReaderSource } from './source';
import { restore, verifyInWorker, type CreateVerifierWorker, type Outcome } from './verification';

/** One verified link or file and everything the page needs to present it. */
export type Session = {
  source: ReaderSource;
  /** The received `p` parameter, for links that keep the signed bytes identical. */
  payload: string | null;
  opened: Opened;
  content: VerifiedContent;
};

export type ReaderState =
  | { kind: 'empty' }
  | { kind: 'verifying'; source: ReaderSource }
  | { kind: 'verified'; session: Session; edition: Digest }
  /** Signed correctly, but the content failed the inert policy; nothing of it is rendered. */
  | { kind: 'content-rejected'; source: ReaderSource; error: ProtocolError; opened: Opened }
  | { kind: 'rejected'; source: ReaderSource; error: ProtocolError }
  /** Valid, but the entry's expiresAt has passed (MP2-156). Nothing of it is shown or kept. */
  | { kind: 'expired'; source: ReaderSource; expiresAt: string }
  /** Verified, but building the page threw; the bytes are kept and nothing of the edition is shown. */
  | { kind: 'render-failed'; source: ReaderSource; opened: Opened; failure: string };

export type ReaderStateKind = ReaderState['kind'];
export type ReadingState = Extract<ReaderState, { kind: 'verified' }>;

/** Moves to `edition` within the session: the entry the link carries. Any other hash is refused (null). */
export function selectEdition(session: Session, edition: Digest): ReadingState | null {
  return session.opened.available.includes(edition) ? { kind: 'verified', session, edition } : null;
}

/** The settled state for a run's outcome. */
export function settle(source: ReaderSource, outcome: Outcome, content: VerifiedContent): ReaderState {
  switch (outcome.status) {
    case 'rejected':
      return { kind: 'rejected', source, error: outcome.error };
    case 'expired':
      return { kind: 'expired', source, expiresAt: outcome.expiresAt };
    case 'content-rejected':
      return { kind: 'content-rejected', source, error: outcome.error, opened: outcome.opened };
    case 'verified': {
      const { opened } = outcome;
      const session: Session = { source, payload: payloadOf(source), opened, content };
      return { kind: 'verified', session, edition: opened.selected };
    }
  }
}

export type VerifyOptions = {
  profile: VerifierProfile;
  signal?: AbortSignal;
  /** A ceiling below the 10-second limit; larger values are clamped to it. */
  processingMilliseconds?: number;
  /** The clock for entry expiry, epoch milliseconds. Defaults to the page's clock, read once when the run starts; tests and inspections set it. */
  now?: number;
  /**
   * Runs the check in a fresh module Worker on `src/worker.ts`, which the page terminates at the
   * ceiling or on cancellation. Without it the check runs on this thread, where the ceiling
   * cannot interrupt synchronous work.
   */
  createWorker?: CreateVerifierWorker;
};

/** Runs the full pipeline for one source with a fresh content policy. */
export async function verifySource(source: ReaderSource, options: VerifyOptions): Promise<ReaderState> {
  // The one place the page reads its clock for a run; it travels to the Worker in the request.
  const run = { profile: options.profile, now: options.now ?? Date.now(), signal: options.signal, processingMilliseconds: options.processingMilliseconds };
  const result = options.createWorker
    ? await verifyInWorker(options.createWorker, source, run)
    : // The verifiers load on this thread only when there is no Worker to run them.
      await (await import('./run')).runVerification(source, run);
  const { outcome, content } = restore(result);
  return settle(source, outcome, content);
}

// ---- Lookups the views share ----

export type EditionView = {
  hash: Digest;
  listing: Listing;
  /** The edition's own frozen configuration, when its record arrived; else the publication's current one. */
  publication: Configuration | undefined;
  record: EditionRecord | undefined;
  /** Shown with no publication around it (DESIGN 34.8), by its own frozen record alone: never by the fallback above. */
  alone: boolean;
};

export function editionView(opened: Opened, hash: Digest): EditionView | undefined {
  const listing = opened.listings.get(hash);
  if (listing === undefined) return undefined;
  const record = opened.records.get(hash);
  const edition = record?.kind === 'edition' ? record : undefined;
  const own = edition ? opened.records.get(edition.publicationHash) : undefined;
  const config = own?.kind === 'publication' ? own : (publicationEntry(opened, listing.publicationId)?.configuration ?? undefined);
  const alone = standsAlone(publicationEntry(opened, listing.publicationId)?.editions, own?.kind === 'publication' ? own.title : undefined, listing.title);
  return { hash, listing, publication: config, record: edition, alone };
}
