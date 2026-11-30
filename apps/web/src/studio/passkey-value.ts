// The passkey's value (DESIGN 27.3, 32.19), the host side: what Studio asks the WebAuthn `largeBlob`
// and `prf` extensions to do inside the prompts passkey.ts makes, and what it learns from the answer.
// One identity passkey holds every publication and its entries. The value holds no secret and no
// draft: what it holds is what the author's own links carry, under a tag made with a key derived from
// the passkey's PRF output (32.19 part 1). PRF is asked only at creation and in reads (32.19 part 3):
// `createExtensions` and `readExtensions` are the only extensions objects that carry it
// (tests/unit/prf-scan.test.ts, T-K3).
//
// Limits (factory/research/passkey-storage.md, experiments/publication-keys/results.md): read or
// write only during get(), never both in one call (iOS: NotAllowedError; Chromium: NotSupportedError);
// a write needs exactly one allowed credential; support is fixed when the passkey is made; no
// compare-and-swap, so the last writer wins. The size a write is offered at is learned per passkey (capacity.ts).
import { encodeBase64Url } from '@manifest/protocol';
import { valueKeyPrfInput } from '@manifest/protocol/v2';
import { afterWrite, CAP, capacityOf, FLOOR, saveCapacity, WHOLE_REFUSAL, writesLimited } from './capacity';
import { LARGE_BLOB_PREFIX, PASSKEY_VALUE, readKey, writeKey } from './local-keys';
import type { Histories } from './gate';

/** What this browser knows of a credential's large blob: from its creation, or from a read or write since. */
export type BlobSupport = 'supported' | 'unsupported' | 'unknown';

const supportKey = (credentialId: string) => `${LARGE_BLOB_PREFIX}${credentialId}`;

export function supportOf(credentialId: string): BlobSupport {
  const value = readKey(supportKey(credentialId));
  return value === 'supported' || value === 'unsupported' ? value : 'unknown';
}

export function recordSupport(credentialId: string, support: Exclude<BlobSupport, 'unknown'>): void {
  writeKey(supportKey(credentialId), support);
}

/**
 * Whether a passkey carries the publisher's issues to another device (owner, 2026-11-30): learned from
 * what it did, never asked. `cannot`: no large blob at its creation, writes held to 2 KB (Chromium's
 * own limit, or a security key) with no larger value read, or a refusal at or under the floor.
 * `carries`: a value of ours read back whole at a useful size (the publisher, one publication and one issue's title measure 731 bytes).
 */
export type Carry = 'carries' | 'cannot' | 'unknown';
const USEFUL = 768;

export function carryOf(credentialId: string): Carry {
  const c = capacityOf(credentialId);
  const support = supportOf(credentialId);
  if (support === 'unsupported' || (c.refused !== null && c.refused <= FLOOR)) return 'cannot';
  // A value of ours larger than 2 KB was read from it: another browser stored the issues there, whatever this one may write (MP2-193 rule 6).
  if (c.proven > WHOLE_REFUSAL) return 'carries';
  if (writesLimited(c)) return 'cannot';
  return support === 'supported' && c.proven >= USEFUL ? 'carries' : 'unknown';
}

// ---- The one PRF input (32.19 part 1), computed once, before any button that prompts is enabled ----

let prfInput: Uint8Array<ArrayBuffer> | null = null;

/** Computes the PRF input. Studio's page script awaits it before it mounts anything that can prompt (write.ts). */
export async function loadPrfInput(): Promise<void> {
  prfInput ??= await valueKeyPrfInput();
}

const prfEval = (): { eval: { first: Uint8Array<ArrayBuffer> } } => {
  if (prfInput === null) throw new Error('the PRF input is not loaded');
  return { eval: { first: prfInput } };
};

/** create(): ask for large blob support where it is offered, and evaluate the PRF (32.19 part 5). Nothing is required. */
export const createExtensions = (): AuthenticationExtensionsClientInputs => ({ largeBlob: { support: 'preferred' }, prf: prfEval() }) as AuthenticationExtensionsClientInputs;

/** Records what create() said about large blob support (absent: the browser does not offer the extension). */
export function recordCreated(credentialId: string, credential: PublicKeyCredential): void {
  const result = (credential.getClientExtensionResults() as { largeBlob?: { supported?: unknown } }).largeBlob;
  recordSupport(credentialId, result?.supported === true ? 'supported' : 'unsupported');
}

/** A SHA-256 of all of `bytes`, base64url: how this browser recognises a value it wrote or took (32b N6, 32.20 C4). Never a name: a name leaves the tag out. */
export async function bytesDigest(bytes: Uint8Array): Promise<string> {
  return encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)));
}

/**
 * What became of a write of `bytes`, as ceremony.commit takes it: true written, false refused (the
 * next one offers less, capacity.ts), null none asked or the passkey holds none (no extension result,
 * or a passkey of unknown support that refused even a value at the floor size).
 */
export function writeOutcome(credentialId: string, credential: PublicKeyCredential, bytes: Uint8Array | null, digest: string | null): boolean | null {
  if (bytes === null) return null;
  const result = (credential.getClientExtensionResults() as { largeBlob?: { written?: unknown } }).largeBlob;
  if (result === undefined) {
    recordSupport(credentialId, 'unsupported');
    return null;
  }
  const written = result.written === true;
  saveCapacity(credentialId, afterWrite(capacityOf(credentialId), bytes, written, digest ?? ''));
  if (written) {
    recordSupport(credentialId, 'supported');
    return true;
  }
  if (supportOf(credentialId) === 'unknown' && bytes.length <= FLOOR) {
    recordSupport(credentialId, 'unsupported');
    return null;
  }
  return false;
}

/** A read: a get() that proves possession, reads the blob and evaluates the PRF (32.19 part 3). It signs nothing that is kept. */
export const readExtensions = (): AuthenticationExtensionsClientInputs => ({ largeBlob: { read: true }, prf: prfEval() }) as AuthenticationExtensionsClientInputs;

/** The account close's get() (32.18, "The folds"): it signs and reads the blob, and never evaluates the PRF, since its assertion leaves the device. */
export const closeReadExtensions = (): AuthenticationExtensionsClientInputs => ({ largeBlob: { read: true } }) as AuthenticationExtensionsClientInputs;

/**
 * The bytes read, or null: no extension result, no blob, or not bytes. A blob read means the credential
 * supports it, noted here unless `note` is false: a login's read notes it only once it has chosen an
 * account (read.ts `judgeOnly`, DESIGN 33.3 L6).
 */
export function readValue(credentialId: string, credential: PublicKeyCredential, note = true): Uint8Array | null {
  const blob = (credential.getClientExtensionResults() as { largeBlob?: { blob?: unknown } }).largeBlob?.blob;
  if (!(blob instanceof ArrayBuffer) && !ArrayBuffer.isView(blob)) return null;
  if (note) recordSupport(credentialId, 'supported');
  const bytes = blob instanceof ArrayBuffer ? new Uint8Array(blob) : new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
  return bytes.length > 0 ? bytes : null;
}

/** The most bytes Studio hands a merge: the cap (MP2-193 rule 1). A larger value is handed over as null, so nothing here writes over it. */
const VALUE_BYTES = CAP;
export const oversized = (value: Uint8Array) => value.length > VALUE_BYTES;

// ---- What came with the passkey at the gate, for home (sessionStorage PASSKEY_VALUE) ----

/** How the gate was passed: making the identity, signing in with a passkey made elsewhere, unlocking this browser's publisher. */
export type GateWay = 'create' | 'sign-in' | 'unlock';

/** A publication's entry republished on top of another browser's (MP2-126): "Edition 3 is now 4". */
export type Republished = { publicationId: string; moves: Array<{ from: number; to: number }> };

/**
 * What home says about it once: `identity`, the value was read (`changed`: it brought something;
 * `needs`: publications whose newest link is needed here; `forks`: entries republished; `resign`:
 * publications whose settings signed here were replaced by another browser's head; `histories`: both
 * key lists of a key history that diverged); `none`, a
 * passkey that carried nothing.
 */
export type Came = { via: GateWay } & ({ kind: 'identity'; changed: boolean; needs?: string[]; forks?: Republished[]; resign?: string[]; histories?: Histories } | { kind: 'none' });

/** What came at the last login, when it was account `projectId`'s: the stored value names its account (DESIGN 33.1). */
export function readCame(storage: Storage | null, projectId: string): Came | null {
  try {
    const parsed = JSON.parse(storage?.getItem(PASSKEY_VALUE) ?? 'null') as (Came & { projectId?: unknown }) | null;
    if (!parsed || typeof parsed.kind !== 'string' || typeof parsed.via !== 'string' || parsed.projectId !== projectId) return null;
    const { projectId: _, ...came } = parsed;
    return came as Came;
  } catch {
    return null;
  }
}

export function writeCame(storage: Storage | null, projectId: string, came: Came | null): void {
  try {
    if (came) storage?.setItem(PASSKEY_VALUE, JSON.stringify({ ...came, projectId }));
    else storage?.removeItem(PASSKEY_VALUE);
  } catch {}
}
