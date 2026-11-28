// What Studio checks before it leaves this browser (DESIGN 32.18 "The folds" and "What beforeLeaving
// answers"; 32.20 C4). Delete account's one prompt signs the account close and reads the large blob
// with no PRF: with the key of that passkey in this tab, the bytes are judged under it; without it,
// a SHA-256 of all the bytes is compared with what this browser last took from or wrote to that
// passkey (a name is not enough: it leaves the tag out). That read sets no session and no basis.
// "Remove from this browser" forces no read: `beforeLeaving` decides from what this browser knows.
import { encodeBase64Url } from '@manifest/protocol';
import type { Author } from './author';
import { bytesDigest, oversized } from './passkey-value';
import { beforeLeaving, sessions } from './session';
import { lastValueOf } from './verdicts';

/** The warning when the passkey's copy is not one this browser has checked, and its two ways on. */
export const UNCHECKED_COPY = 'Your passkey holds a copy this browser has not checked.';
export const CHECK_PASSKEY = 'Check your passkey';
export const DELETE_ANYWAY = 'Delete anyway';

/** What this browser knows of its copy, for `beforeLeaving`. */
async function copyOf(author: Author) {
  const identity = await author.call2('identity.read', { projectId: author.projectId }).catch(() => null);
  return identity?.passkey ?? null;
}

/**
 * After Delete account's prompt: `go` when the bytes the account close read are a value this browser
 * holds everything of, else `warn`. `value`: what that get() read (null: nothing).
 */
export async function afterAccountClose(author: Author, credentialId: string, value: Uint8Array | null): Promise<'go' | 'warn'> {
  const snapshot = sessions().snapshot(author.projectId);
  if (snapshot?.credentialId === credentialId && sessions().holdsKey(author.projectId)) {
    // This tab holds that passkey's key: core judges the bytes under it, and the copy state says whether this browser holds more.
    const merged = await author.call2('value.merge', { projectId: author.projectId, bytes: value === null ? '' : oversized(value) ? null : encodeBase64Url(value) }).catch(() => null);
    const said = beforeLeaving({ fresh: true, copy: await copyOf(author), readFailed: merged === null || merged.outcome === 'refused', wroteSinceRead: false });
    return said === 'go' || said === 'note' ? 'go' : 'warn';
  }
  // No key here (a reloaded tab): compare all the bytes with what this browser last took or wrote.
  const last = lastValueOf(credentialId);
  if (value === null) return last === null ? 'go' : 'warn';
  return last !== null && last.bytes === (await bytesDigest(value)) ? 'go' : 'warn';
}

/** "Remove from this browser": what its dialog shows first. A read is offered, never forced. */
export async function beforeRemoving(author: Author | null): Promise<'offer-read' | 'warn' | 'note' | 'go'> {
  if (!author) return 'offer-read';
  return beforeLeaving({ fresh: sessions().snapshot(author.projectId) !== null, copy: await copyOf(author), readFailed: false, wroteSinceRead: sessions().wroteSinceRead(author.projectId) });
}
