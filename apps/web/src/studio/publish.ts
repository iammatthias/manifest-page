// The publish dialog's states (flow.md, screen 4; MP-CNT-008). Each is one observable state, with one
// line of text for the polite live region.
import type { ApiError, DataOf2, Diagnostic, PublishState, ReviewSummary } from '@manifest/core';
import { LIMITS } from '@manifest/protocol';
import type { EditionSource, ShelfEdition } from './shelf';
import { signingFailureMessage } from '../sw/offline';
import { imagesIn } from '@manifest/core/assets';
import { plainMessage } from './author';

/** A problem that stops publishing, with the place in the text it is about when there is one. */
export type Blocker = { message: string; range: import('@manifest/editor').SourceRange | null; place: BlockerPlace | null };

/** An image with no description stops publishing; the link beside this puts the caret in its field. */
export const DESCRIBE_EACH = 'Describe each image.';

/** Where a blocker sends the writer: the title, the text, or the first image without a description. */
export type BlockerPlace = 'title' | 'text' | 'image';

export type PublishView =
  /** Publish asks which publication: every one here is one no signature here covers, so none is assumed (DESIGN 29.3 item 10). */
  | { step: 'choosing' }
  | { step: 'preparing' }
  /**
   * No ceremony can be prepared until the passkey is read (MP2-227), as after a page load: the button
   * is "Check passkey", and its tap reads the passkey and then shows the review, whose "Sign and
   * publish" is one prompt. Nothing is signed that was not on the screen (MP-PUB-007, DESIGN 32.18).
   */
  | { step: 'read-first'; notice: string | null; number: number | null }
  /** That tap's read, or the act's own prompt after it: one line of status (act.ts READING_LINE, then "Publishing…"). */
  | { step: 'reading'; line: string }
  /** The second prompt did not start on its own: "Continue" makes it. */
  | { step: 'continue'; prepared: Prepared; review: ReviewSummary; run: () => void }
  | { step: 'blocked'; blockers: Blocker[] }
  | { step: 'ready'; prepared: Prepared; review: ReviewSummary; notice: string | null }
  | { step: 'publishing'; phase: PublishState['phase']; prepared: Prepared; review: ReviewSummary }
  | { step: 'failed'; message: string; retry: Retry }
  | { step: 'published'; published: Published };

/**
 * A preparation, of either format: what edition.publish takes, when the entry will expire (null:
 * never), and `reviewed`, what its review shows (`reviewedOf`).
 */
export type Prepared = { preparationId: string; expiresAt: string | null; reviewed: string };

/** What the published card shows. `url` is null when the edition is too long for a link. */
/** `waits`: its link waits for one more signature here (`head-unsigned`: the read brought this browser's own head, its signature not yet kept), which home's Copy link makes. */
export type Published = { source: EditionSource; editionId: string; url: string | null; number: number | null; title: string; date: string; expiresAt: string | null; long: boolean; waits?: boolean };

/** How a failure is retried: sign the same preparation again, or prepare from the current draft. */
export type Retry = 'publish' | 'prepare';

/** What a writer reads for each step: plain words. */
const PHASE_STATUS: Record<PublishState['phase'], string> = {
  prepared: 'Getting ready',
  'awaiting-proof': 'Waiting for your passkey',
  verifying: 'Checking',
  committing: 'Saving',
  'signed-uncommitted': 'Not published',
  published: 'Published',
  failed: 'Not published',
};

/** MP-CNT-008's names for the same steps, kept in data-phase for tests. The amendment keeps the steps and plainer words. */
const SPEC_PHASE: Record<PublishState['phase'], string> = {
  prepared: 'Preparing',
  'awaiting-proof': 'Awaiting passkey',
  verifying: 'Verifying signature',
  committing: 'Committing',
  'signed-uncommitted': 'Failed',
  published: 'Published',
  failed: 'Failed',
};

export const phaseStatus = (phase: PublishState['phase']) => PHASE_STATUS[phase];

/** The spec's name for the state a view shows. */
export function specPhaseOf(view: PublishView): string {
  switch (view.step) {
    // Before any preparation: the spec has no name for it.
    case 'choosing':
      return 'Choosing';
    case 'preparing':
      return 'Preparing';
    case 'read-first':
      return 'Ready';
    case 'reading':
      return 'Reading';
    case 'continue':
      return 'Awaiting passkey';
    case 'blocked':
    case 'ready':
      return view.step === 'ready' ? 'Ready' : 'Blocked';
    case 'publishing':
      return SPEC_PHASE[view.phase];
    case 'failed':
      return 'Failed';
    case 'published':
      return 'Published';
  }
}

/** The short state name for the polite live region. */
export function statusOf(view: PublishView): string {
  switch (view.step) {
    case 'choosing':
      return CHOOSE_PUBLICATION;
    case 'preparing':
      return 'Getting ready';
    case 'read-first':
      return view.notice ? 'Not published' : CHECK_PASSKEY;
    case 'reading':
      return view.line;
    case 'continue':
      return 'Continue to publish';
    case 'blocked':
      return 'Cannot publish';
    case 'ready':
      return view.notice ? 'Not published' : 'Ready to publish';
    case 'publishing':
      return PHASE_STATUS[view.phase];
    case 'failed':
      return 'Not published';
    case 'published':
      return 'Published';
  }
}

/** What the dialog says while "Publish to" has no choice made, and that field's empty choice. */
export const CHOOSE_PUBLICATION = 'Choose a publication';
export const NOT_CHOSEN = 'Not chosen';

export const CANCELLED = 'Cancelled. Nothing was published.';
/** Publish's button when the passkey is read before any review can be prepared. */
export const CHECK_PASSKEY = 'Check passkey';
/** The act's own line after the read (32.18, "One tap, two prompts"). */
export const PUBLISHING_LINE = 'Publishing…';
/** The cancelled line, with the offline note when the browser is offline. */
export const cancelledLine = () => signingFailureMessage(CANCELLED);

/**
 * What each publish failure says and how it is retried (MP-PUB-008, MP-PUB-009). A cancelled or
 * refused passkey prompt returns to the same dialog with the same button, so it is not a failure view.
 * `publish`: send the same signature again (core kept the signed edition); `prepare`: start again.
 */
export function recoveryFor(error: ApiError, phase: PublishState['phase'] | null, writeAsked = false): { message: string; retry: Retry } {
  const recovery = recoveryOf(error, phase);
  // A refused commit after a write ends the session (DESIGN 32.8, 32.16), so the same signature cannot be sent again: the next tap reads the passkey back.
  if (!writeAsked || recovery.retry !== 'publish') return recovery;
  return { message: phase === 'signed-uncommitted' ? 'Signed, but not saved in this browser. Try again.' : recovery.message, retry: 'prepare' };
}

function recoveryOf(error: ApiError, phase: PublishState['phase'] | null): { message: string; retry: Retry } {
  if (phase === 'signed-uncommitted') {
    return { message: 'Signed, but not saved in this browser. Try again to finish without signing again.', retry: 'publish' };
  }
  switch (error.code) {
    case 'STALE_PREPARATION':
      return { message: 'The draft changed. Try again.', retry: 'prepare' };
    case 'STALE_REVISION':
      return { message: 'The draft changed in another tab. Try again.', retry: 'prepare' };
    case 'STORAGE_QUOTA':
    case 'STORAGE_UNAVAILABLE':
      return { message: plainMessage(error), retry: 'publish' };
    case 'PROCESSING_LIMIT':
      // The draft took longer to check than the deadline: trying again alone does not help.
      if (error.diagnosticCode === 'compile-timeout') return { message: 'Checking the draft took too long. Remove some nested formatting, then try again.', retry: 'prepare' };
      console.warn('Publishing failed', error.code, error.message);
      return { message: 'Not published. Try again.', retry: 'prepare' };
    default:
      // The engine's words stay in the console; the screen says what to do.
      console.warn('Publishing failed', error.code, error.message);
      return { message: 'Not published. Try again.', retry: 'prepare' };
  }
}

/** Where each core blocker is fixed. `empty-edition` is a body with no visible text, which Studio's own check (a blank body) does not catch. */
const PLACES: Record<string, BlockerPlace> = { 'missing-title': 'title', 'image-missing-alt': 'image', 'empty-edition': 'text' };

/** Core's blockers, matched to the compiler's findings so each can point at its place in the text. */
export function blockersOf(diagnostics: readonly Diagnostic[], ranged: readonly import('@manifest/editor').Diagnostic[]): Blocker[] {
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const located = ranged.filter((d) => d.severity === 'error' && d.range);
  const blockers: Blocker[] = located.map((d) => ({ message: d.message, range: d.range ?? null, place: 'text' as const }));
  // Blockers the compiler does not report (an empty draft, a size limit) keep core's own words.
  const compilerCodes = new Set(located.map((d) => d.code));
  for (const d of errors) {
    if (compilerCodes.has(d.code)) continue;
    blockers.push({ message: d.message, range: null, place: PLACES[d.code] ?? null });
  }
  return blockers.length > 0 ? blockers : [{ message: 'Check your draft.', range: null, place: 'text' }];
}

/**
 * What stops a draft before any publishing step: no title, no text, or an image with no description.
 * Checked here so nobody starts a publication for a draft that cannot be published yet.
 */
export function emptyDraftBlocker(draft: { title: string; markdown: string }): Blocker | null {
  if (!draft.title.trim()) return { message: 'Add a title.', range: null, place: 'title' };
  if (!draft.markdown.trim()) return { message: 'Add some text.', range: null, place: 'text' };
  if (draft.markdown.includes('asset:') && (imagesIn(draft.markdown) ?? []).some((image) => image.alt.trim() === '')) return { message: DESCRIBE_EACH, range: null, place: 'image' };
  return null;
}

/** Forwards the author service's publish states to whichever dialog is listening. */
export class PublishStates {
  private listener: ((state: PublishState) => void) | null = null;

  readonly observe = (_preparationId: string, state: PublishState) => this.listener?.(state);

  listen(listener: (state: PublishState) => void): () => void {
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }
}

const groups = new Intl.NumberFormat('en');
export const count = (value: number) => groups.format(value);

export function bytes(value: number): string {
  if (value < 1024) return `${count(value)} bytes`;
  return `${(value / 1024).toFixed(1)} KiB`;
}

/** A file name for the .manifest download, from the entry's title. */
export function bundleFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${slug || 'issue'}.manifest`;
}

type HeadPreparation = Extract<DataOf2['edition.prepare'], { state: 'ready' | 'stale' }>;

/**
 * What a review shows of a preparation, as one string: the entry as it would be signed (its edition
 * record without the times a new preparation draws again), its number, how it is shared, and the
 * lines the prompt also signs, in the words drawn. Two preparations with the same string sign the
 * same thing on the screen, so a tap's read may go on to sign only when the new one matches what the
 * person reviewed (act.ts `seen`).
 */
export function reviewedOf(result: Pick<HeadPreparation, 'preview' | 'sequence' | 'outputFormat'>, lines: { name: string | null; also: string | null }): string {
  const edition = result.preview.records.find(({ record }) => (record as { kind?: unknown }).kind === 'edition')?.record as Record<string, unknown> | undefined;
  const { createdAt: _, expiresAt: __, ...entry } = edition ?? {};
  return JSON.stringify([entry, result.sequence, result.outputFormat, lines.name, lines.also]);
}

/** When the prepared entry expires, from its edition record; null when it never does. */
export function expiresAtOf(result: HeadPreparation): string | null {
  const edition = result.preview.records.find(({ record }) => (record as { kind?: unknown }).kind === 'edition')?.record as { expiresAt?: unknown } | undefined;
  return typeof edition?.expiresAt === 'string' ? edition.expiresAt : null;
}

/**
 * The review of a version 2 preparation, in version 1's shape so the dialog shows both the same
 * way. A version 2 link carries one edition: the new one; the one it follows is not in it.
 */
export function reviewOf2(result: HeadPreparation, publication: { publicationId: string; title: string }, previous: Pick<ShelfEdition, 'editionId' | 'number' | 'title'> | null): ReviewSummary {
  const edition = result.preview.records.find(({ record }) => (record as { kind?: unknown }).kind === 'edition')?.record as { title?: unknown; sourceHash?: unknown } | undefined;
  const title = typeof edition?.title === 'string' ? edition.title : '';
  const urlCharacters = result.estimatedUrlCharacters ?? LIMITS.shareUrlCharacters + 1;
  const editions = [
    ...(previous ? [{ editionHash: previous.editionId, title: previous.title, sequence: previous.number, isNew: false, included: false }] : []),
    { editionHash: result.editionId, title, sequence: result.sequence, isNew: true, included: true },
  ];
  return {
    publisherFingerprint: result.preview.head.publisherId,
    publication,
    editionTitle: title,
    sourceIncluded: typeof edition?.sourceHash === 'string',
    outputFormat: result.outputFormat,
    catalog: [{ publicationId: publication.publicationId, title: publication.title, editions }],
    sizes: {
      canonicalBytes: result.canonicalLinkBytes,
      compressedBytes: result.estimatedCompressedBytes,
      urlCharacters,
      warningCharacters: LIMITS.shareUrlWarningCharacters,
      limitCharacters: LIMITS.shareUrlCharacters,
      overWarning: urlCharacters > LIMITS.shareUrlWarningCharacters,
      overLimit: result.estimatedUrlCharacters === null,
    },
    blockers: result.diagnostics.filter((d) => d.severity === 'error'),
    warnings: result.diagnostics.filter((d) => d.severity === 'warning'),
  };
}
