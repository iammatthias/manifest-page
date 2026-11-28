// One tap, two prompts (DESIGN 32.18; 32.20 C9): the helper every surface that writes the passkey
// uses for its act's button. When the session allows the armed write (the tap check), the tap is the
// act's one prompt. Otherwise (the prepare answered `read-needed`, or the session lapsed, changed,
// ended or this tab holds no key after a reload) the same tap runs the read and then the act: read,
// judge and merge (read.ts), prepare, tap check, seal, write. The read is the tap's first prompt; the
// write follows through `chained` (platform.ts), which waits for focus and, where the engine refuses
// a second prompt with no tap, answers `continue`: the surface then draws "Continue".
//
// The chain stops after the read when the merge changed what the act would sign (something arrived,
// a fork, a refusal, a verdict that does not let this browser write, or unsigned input the person has
// not seen), or when the surface says the new preparation is not what the person reviewed before the
// tap (`seen`; Publish, MP-PUB-007): the surface shows what it must, and its button is an ordinary
// one-prompt act. A cancel at the read leaves no session change; a cancel at the write leaves the
// session the read made.
import type { StudioStore } from '@manifest/adapters-browser';
import type { HeadCeremony } from '@manifest/core';
import type { VerifierProfile } from '@manifest/protocol';
import type { Author } from './author';
import { PasskeyError, READ_FIRST, perform, read, tapReady, type ArmedCeremony, type ArmedRead, type Performed } from './passkey';
import { chained, documentFocus, refusedByElapsedTime } from './platform';
import { readOwn, stops, type Read } from './read';
import { shownFor } from './shown';

/** The one line of status between the prompts, then the act's own ("Publishing…", "Saving…", "Deleting…"). */
export const READING_LINE = 'Reading your passkey…';

/** The surface's part of an act. */
export type Act<R> = {
  /** The ceremony the button holds now, or null when its prepare answered `read-needed`. */
  ready: ArmedCeremony | null;
  /** The read of the passkey the act writes, armed before the button is enabled. */
  reading: ArmedRead | null;
  /**
   * Prepares the act again after the read: sets the surface's own state (so what the prompt covers is
   * drawn) and answers the armed ceremony, or null when there is nothing to perform now.
   */
  prepare(): Promise<ArmedCeremony | null>;
  /** The commit and whatever follows, once the prompt answered. */
  finish(ready: ArmedCeremony, performed: Performed): Promise<R>;
  /** Status between the prompts: READING_LINE, then `actLine`. */
  status(line: string): void;
  actLine: string;
  /**
   * Whether what `prepare` just drew is what the person saw before the tap. Absent: the surface draws
   * all of it beside the button, and shown.ts's door decides. False: the chain stops after the read.
   */
  seen?: (next: ArmedCeremony) => boolean;
};

/**
 * `done`: the act's prompt answered and `finish` returned. `stopped`: the read changed what the act
 * would sign, or it may not write: the surface shows what it has now. `continue`: the second prompt did
 * not start; `run` makes it, from the tap on the surface's "Continue".
 */
export type ActResult<R> = { kind: 'done'; value: R } | { kind: 'stopped'; read: Read } | { kind: 'continue'; run: () => Promise<ActResult<R>> };

export type ActContext = { profile: VerifierProfile; author: Author; store: Pick<StudioStore, 'preferCredential'> };

/** A head the prompt signs whose unsigned input the person has not seen yet (29.3 item 4): the chain stops so it is shown first. */
const unseen = (ready: ArmedCeremony) => ready.ceremony.kind !== 'save' && ready.ceremony.kind !== 'close' && (ready.ceremony as HeadCeremony).covers.unsigned !== null;

/** Waits, for at most a second, until what a head ceremony covers is drawn (shown.ts); a save or a close draws nothing. */
async function drawn(ready: ArmedCeremony): Promise<boolean> {
  const head = ready.ceremony.kind === 'save' || ready.ceremony.kind === 'close' ? null : (ready.ceremony as HeadCeremony);
  if (!head) return true;
  for (const from = performance.now(); performance.now() - from < 1000; await new Promise((resolve) => setTimeout(resolve, 16))) if (shownFor(head)) return true;
  return false;
}

const done = <R>(value: R): ActResult<R> => ({ kind: 'done', value });

/**
 * The act's tap. Call it first in the click handler: whichever prompt comes first (the act's, or the
 * read) is made before its first await. Rejects with the prompt's own PasskeyError (a cancel) or the
 * commit's error, as the surface's one-prompt path does.
 */
export function act<R>(context: ActContext, surface: Act<R>): Promise<ActResult<R>> {
  const { ready } = surface;
  if (ready && tapReady(ready.armed) === 'ok') return perform(ready).then((performed) => surface.finish(ready, performed).then(done));
  if (!surface.reading) return Promise.reject(new PasskeyError('withdrawn', READ_FIRST));
  const answered = read(surface.reading);
  surface.status(READING_LINE);
  return answered.then(async (assertion) => {
    const got = await readOwn(context.profile, context.author, context.store, assertion);
    if (stops(got)) return { kind: 'stopped', read: got } as const;
    const next = await surface.prepare();
    if (next === null || unseen(next) || (surface.seen && !surface.seen(next)) || !(await drawn(next))) return { kind: 'stopped', read: got } as const;
    surface.status(surface.actLine);
    // Only a refusal before any prompt is tried again: a cancel by the person, or Studio's own refusal (a withdrawn tab, covers not drawn), is not.
    const second = await chained(() => perform(next), documentFocus(document), (error, ms) => error instanceof PasskeyError && error.reason === 'cancelled' && refusedByElapsedTime(error, ms));
    if (!second.ok) {
      const run = (): Promise<ActResult<R>> => perform(next).then((performed) => surface.finish(next, performed).then(done));
      return { kind: 'continue', run } as const;
    }
    return done(await surface.finish(next, second.value));
  });
}

/** Whether an error is core's answer that no ceremony could be prepared until the passkey is read (MP2-227). */
export const readNeeded = (error: unknown): boolean => {
  const e = (error as { error?: { code?: string; diagnosticCode?: string | null } } | null)?.error;
  return e?.code === 'STALE_PREPARATION' && e.diagnosticCode === 'read-needed';
};
