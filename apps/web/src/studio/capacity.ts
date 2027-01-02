// How many bytes of value each passkey takes, learned from what it did (DESIGN.md 23.3, MP2-193). No
// prompt is ever spent to find out: every number comes from a write a signature made anyway, or from
// a value read at sign-in, unlock or Refresh.
//
//   proven   the largest value this passkey is known to hold: one read back exactly as this browser
//            wrote it, or any value of ours read from it (another browser wrote it, so it fit there).
//   refused  the smallest value it refused (`written: false`) or cut short (read back shorter than
//            written, the same bytes from the start, and no longer a value of ours).
//   browser  the most a write request may carry: the smallest write this browser failed the whole get()
//            over (Chromium's own 2 KB check, made before the authenticator is asked; it holds for every
//            passkey in this browser, so it is also kept once for all of them), or a security key's
//            small store, known from its transports when it is made. No read clears it.
//   read     the largest value read from it that the merge did not take as ours (a newer format, a
//            damaged value, another's). It never grows the offer, since it was not read back whole,
//            but rule 6 holds it like any other value read (MP2-202): bytes this browser could not
//            read are never shrunk by a write it cannot fit them in. A value of ours read since clears it.
//   last     what this browser wrote last, by length and a SHA-256 of all its bytes, to recognise it
//            when it is read back (design review 32b N6), and its first bytes, to tell it cut short
//            from other bytes that are shorter: those say nothing of what the passkey holds. The caller computes the digest, so this
//            module stays synchronous.
//
// MP2-193: no offer is ever above CAP (rule 1); only a read moves `proven` (rule 2); an offer is the
// larger of START and twice `proven` (rule 3, so a passkey reaches 512 KB only through about 128 KB
// and 256 KB, each read back whole); the first offer is START (rule 4); a refusal lowers the
// offer (rule 5); and an offer smaller than the largest value read from the passkey becomes 0, so
// this browser signs without writing and never shrinks what another browser stored (rule 6).
// All of it is public, like the credential id.
import { encodeBase64Url } from '@manifest/protocol';
import { readKey, writeKey, BLOB_WRITE_LIMIT, CAPACITY_PREFIX } from './local-keys';

export const KB = 1024;
/** How much of the last write `last.head` keeps: past the envelope, which bytes altered by someone else can share (DESIGN 32.19). */
const HEAD = 512;
/** No value is ever offered above this, on any device (MP2-193 rule 1). */
export const CAP = 512 * KB;
/** The sizes a write is offered at: under 1 KB for a security key's shared array (about 960 bytes usable), up to the cap. */
export const TIERS = [512, 768, 896, ...[1, 2, 4, 8, 16, 32, 64, 128, 256, 512].map((k) => k * KB)];
/** The first offer for a passkey nothing is known of, and the least step of growth. */
export const START = 128 * KB;
/** At or under this a refusal says the passkey stores nothing at all: the CTAP floor is 1,024 bytes for the whole array, about 960 for one value. */
export const FLOOR = 960;
/** Writes read back intact after a refusal before the refused size is offered again: a refusal may have been passing. */
export const RETRY_AFTER = 8;
/** The most a browser that fails the whole get() over a write is offered next: such a browser checks the size against a small authenticator. */
export const WHOLE_REFUSAL = 2 * KB;

/** `hash`: base64url SHA-256 of every byte this browser wrote last (`bytesDigest` in passkey-value.ts). `head`: its first bytes, base64url, absent from a record an older Studio kept. */
type LastWrite = { length: number; hash: string; head?: string };
export type Capacity = { proven: number; refused: number | null; last: LastWrite | null; since?: number; browser?: number | null; read?: number | null };
const EMPTY: Capacity = { proven: 0, refused: null, last: null };

const headOf = (bytes: Uint8Array) => encodeBase64Url(bytes.subarray(0, HEAD));

/** `value` is the start of this browser's last write and nothing else. */
function isCutShort(last: LastWrite, value: Uint8Array): boolean {
  if (last.head === undefined || value.length >= last.length) return false;
  // Whole groups of three bytes: the last characters of a shorter value's base64url also depend on where it ends.
  const whole = Math.floor(Math.min(HEAD, value.length) / 3) * 4;
  return whole > 0 && headOf(value).slice(0, whole) === last.head.slice(0, whole);
}

const below = (limit: number) => TIERS.filter((t) => t < limit).at(-1) ?? 0;

/** What the passkey and the browser allow, before rule 6. */
function offerOf(c: Capacity): number {
  // Twice what was read back, not the tier above it: a value packed for an offer lands just under it (the fit stops short of the bound), so a tier step would never grow past START.
  const grown = Math.min(CAP, Math.max(START, 2 * c.proven));
  // Never less than what the passkey is seen to hold, until this browser was refused at that size itself.
  const passkey = c.refused === null ? grown : Math.min(grown, c.refused > c.proven ? Math.max(c.proven, below(c.refused)) : below(c.refused));
  return c.browser == null ? passkey : Math.min(passkey, below(c.browser));
}

/** The largest value read from the passkey, of ours or not: what rule 6 never shrinks. */
const largestRead = (c: Capacity) => Math.max(c.proven, c.read ?? 0);

/** The bytes the next write may take: 0 when that would be less than a value read from this passkey (rule 6). */
export function budgetOf(c: Capacity): number {
  const offer = offerOf(c);
  return offer < largestRead(c) ? 0 : offer;
}

/** Rule 6 binds: this browser read a larger value from the passkey than it may write, so it signs without writing. */
export const cannotSave = (c: Capacity) => offerOf(c) < largestRead(c);

/**
 * Rule 6 for the person's own choice to replace what the passkey holds (29.9): only a value of ours this
 * browser read whole and cannot write back blocks it. Bytes it could not read do not: the choice is the way out of them.
 */
export const cannotReplace = (c: Capacity) => offerOf(c) < c.proven;

/** The person chose to replace what the passkey holds: the bytes this browser could not read no longer hold its writes back. */
export const afterReplaceChoice = (c: Capacity): Capacity => ({ ...c, read: null });

/** This browser saw the passkey hold a value, or wrote one to it: no bytes from it now is a value that did not arrive, not an empty passkey (29.9). */
export const heldBefore = (c: Capacity) => c.proven > 0 || c.last !== null || (c.read ?? 0) > 0;

/** After a signature offered `bytes`, whose SHA-256 is `digest`: `written` as the browser reported it. `written: true` moves nothing but `last` (rule 2). */
export function afterWrite(c: Capacity, bytes: Uint8Array, written: boolean, digest: string): Capacity {
  if (written) return { ...c, last: { length: bytes.length, hash: digest, head: headOf(bytes) } };
  return { ...c, refused: Math.min(c.refused ?? Infinity, bytes.length), since: 0 };
}

/** After the browser failed the whole get() over a write of `bytes` (and signed without it): nothing over 2 KB from this browser again. */
export const afterWholeRefusal = (c: Capacity, bytes: Uint8Array): Capacity => ({ ...c, browser: Math.min(c.browser ?? Infinity, bytes.length, WHOLE_REFUSAL + 1) });

/** Writes are held to the whole-refusal size: this browser refused one over it, or the passkey is a security key. Entries past that are not on the passkey. */
export const writesLimited = (c: Capacity) => c.browser != null;

/** Only roaming transports: a security key over USB, NFC or Bluetooth, whose store is about 1 KB. A phone (hybrid) or this device (internal) is not one. */
const ROAMING = new Set(['usb', 'nfc', 'ble']);
export const isSecurityKey = (transports: readonly string[]) => transports.length > 0 && transports.every((t) => ROAMING.has(t));

/** After a read (sign-in, unlock, a read before a write): `ours` is whether the merge took the value as one of ours; `digest` its SHA-256. */
export function afterRead(c: Capacity, value: Uint8Array | null, ours: boolean, digest: string | null): Capacity {
  if (value === null || value.length === 0) return c;
  const mine = c.last !== null && c.last.length === value.length && c.last.hash === digest;
  if (mine && c.refused !== null) {
    // Enough intact writes since a refusal: offer the refused size again once (a success may try a larger one later).
    const since = (c.since ?? 0) + 1;
    if (since >= RETRY_AFTER) return { ...c, proven: Math.max(c.proven, value.length), refused: null, since: 0, read: null };
    return { ...c, proven: Math.max(c.proven, value.length), since, read: null };
  }
  if (mine || ours) return { ...c, proven: Math.max(c.proven, value.length), refused: c.refused !== null && c.refused <= value.length ? null : c.refused, read: null };
  // The passkey cut this browser's last write short. Those bytes are this browser's own, so rule 6 does not hold them.
  if (c.last !== null && isCutShort(c.last, value)) return { ...c, refused: Math.min(c.refused ?? Infinity, c.last.length) };
  return { ...c, read: Math.max(c.read ?? 0, value.length) };
}

const key = (credentialId: string) => `${CAPACITY_PREFIX}${credentialId}`;

/** The whole-refusal limit this browser learned on any passkey, or null. */
function browserLimit(): number | null {
  const limit = Number(readKey(BLOB_WRITE_LIMIT));
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

/** A passkey's own record, with the browser's whole-refusal limit applied to it too. */
export function capacityOf(credentialId: string): Capacity {
  const own = ownCapacity(credentialId);
  const limit = browserLimit();
  return limit === null ? own : { ...own, browser: Math.min(own.browser ?? Infinity, limit) };
}

function ownCapacity(credentialId: string): Capacity {
  try {
    const parsed = JSON.parse(readKey(key(credentialId)) ?? 'null') as Partial<Capacity> | null;
    if (!parsed || typeof parsed.proven !== 'number') return EMPTY;
    return {
      proven: parsed.proven,
      refused: typeof parsed.refused === 'number' ? parsed.refused : null,
      last: parsed.last && typeof parsed.last.length === 'number' && typeof parsed.last.hash === 'string' ? { length: parsed.last.length, hash: parsed.last.hash, ...(typeof parsed.last.head === 'string' ? { head: parsed.last.head } : {}) } : null,
      since: typeof parsed.since === 'number' ? parsed.since : 0,
      browser: typeof parsed.browser === 'number' ? parsed.browser : null,
      read: typeof parsed.read === 'number' ? parsed.read : null,
    };
  } catch {
    return EMPTY;
  }
}

export const saveCapacity = (credentialId: string, c: Capacity) => writeKey(key(credentialId), JSON.stringify(c));

export const noteReplaceChoice = (credentialId: string) => saveCapacity(credentialId, afterReplaceChoice(capacityOf(credentialId)));

/** The browser failed the whole get() over a write of `bytes`: learned for this passkey and, since the check is the browser's, for every passkey here. */
export function noteWholeRefusal(credentialId: string, bytes: Uint8Array): void {
  const c = afterWholeRefusal(capacityOf(credentialId), bytes);
  saveCapacity(credentialId, c);
  writeKey(BLOB_WRITE_LIMIT, String(c.browser));
}

/** A passkey just made: a security key starts under the whole-refusal size, so its first write is not refused whole. */
export function noteCreated(credentialId: string, transports: readonly string[]): void {
  if (isSecurityKey(transports)) saveCapacity(credentialId, { ...capacityOf(credentialId), browser: WHOLE_REFUSAL + 1 });
}

/** The host's pointerBudget: what the passkey with this credential id is offered next. */
export const pointerBudget = (credentialId: string) => budgetOf(capacityOf(credentialId));

/**
 * The bytes the passkeys this browser knows are offered next: the smallest learned budget among
 * those it writes to, or the first offer when none was learned yet. For the image tool's count of
 * entries a passkey's value holds; never a probe. A passkey this browser does not write to (rule 6)
 * does not count.
 */
export function learnedBudget(): number {
  const budgets: number[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name?.startsWith(CAPACITY_PREFIX)) continue;
      const budget = pointerBudget(name.slice(CAPACITY_PREFIX.length));
      if (budget > 0) budgets.push(budget);
    }
  } catch {
    // No storage: the first offer.
  }
  return budgets.length > 0 ? Math.min(...budgets) : START;
}
