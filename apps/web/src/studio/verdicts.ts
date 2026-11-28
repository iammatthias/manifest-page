// What this browser knows of each passkey besides its pin (DESIGN 32.20): the verdict of the last read
// in this tab, whether the person chose "Replace" over the bytes it found, what this browser last
// wrote to it or took from it, and whether it was made here as a roaming key. read.ts writes the
// verdicts; passkey.ts notes each committed write; write.ts hands core `pointerBudgetFor`, so a
// passkey this browser may not write is offered 0 bytes and core signs without a write, exactly as
// for a passkey with no large blob.
import { encodeBase64Url } from '@manifest/protocol';
import { pointerBudget } from './capacity';
import { CREATION_KEY_DIFFERS, LAST_VALUE_PREFIX, REPLACED_PREFIX, ROAMING_PREFIX, VERDICTS, readKey, removeKey, writeKey } from './local-keys';
import { pinAfter, pinOf, savePin, type Judged } from './pin';

/**
 * The last verdict of a read of one passkey in this tab. `bytes`: a SHA-256 of all the bytes that
 * read found, null for none. `replaced`: they are the bytes the person chose to replace (`noteReplaced`).
 */
export type Kept = Judged & { bytes?: string | null; replaced?: boolean };

const tabSession = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};

const VERDICT_NAMES = new Set(['vouched', 'empty', 'no-key', 'key-changed', 'rekey', 'other-key', 'unvouched']);
const REPLACE_NAMES = new Set(['offer', 'warned', 'withheld']);

/** The tab's verdicts: in memory, and in sessionStorage so a reload still knows them. Parsed at the boundary. */
let kept: Map<string, Kept> | null = null;
function verdicts(): Map<string, Kept> {
  if (kept) return kept;
  kept = new Map();
  try {
    const parsed = JSON.parse(tabSession()?.getItem(VERDICTS) ?? '{}') as Record<string, Partial<Kept>>;
    for (const [id, v] of Object.entries(parsed ?? {})) {
      if (typeof v?.verdict !== 'string' || !VERDICT_NAMES.has(v.verdict) || typeof v.write !== 'boolean' || typeof v.replace !== 'string' || !REPLACE_NAMES.has(v.replace)) continue;
      const bytes = typeof v.bytes === 'string' ? v.bytes : null;
      kept.set(id, { verdict: v.verdict, write: v.write, replace: v.replace, bytes, ...(v.replaced === true ? { replaced: true } : {}) } as Kept);
    }
  } catch {}
  return kept;
}
function store(): void {
  try {
    tabSession()?.setItem(VERDICTS, JSON.stringify(Object.fromEntries(verdicts())));
  } catch {}
}

/** The verdict of the last read of this passkey in this tab, or null when none was made (or it was forgotten). */
export const verdictOf = (credentialId: string): Kept | null => verdicts().get(credentialId) ?? null;

/** The bytes the person chose to replace on this passkey, by their SHA-256, or null. */
const replacedBytes = (credentialId: string): string | null => readKey(`${REPLACED_PREFIX}${credentialId}`);

/**
 * A read's verdict, with a SHA-256 of all the bytes it found. When those are the bytes the person
 * chose to replace, the choice stands: core's copy is still `stale` from that choice (value.overwrite),
 * so the read is not merged again and the write that follows goes. Any other bytes end the choice.
 */
export function keepVerdict(credentialId: string, judged: Judged, bytes: string | null = null): Kept {
  const chosen = replacedBytes(credentialId);
  const replaced = chosen !== null && bytes === chosen;
  if (chosen !== null && !replaced) removeKey(`${REPLACED_PREFIX}${credentialId}`);
  const next: Kept = { verdict: judged.verdict, write: judged.write, replace: judged.replace, bytes, ...(replaced ? { replaced: true } : {}) };
  verdicts().set(credentialId, next);
  store();
  return next;
}

/**
 * The person chose "Replace" (or "Replace anyway") over what the last read of this passkey found: its
 * writes go again until one is committed, for as long as the passkey holds those same bytes.
 */
export function noteReplaced(credentialId: string): void {
  const v = verdictOf(credentialId);
  if (!v) return;
  if (v.bytes) writeKey(`${REPLACED_PREFIX}${credentialId}`, v.bytes);
  verdicts().set(credentialId, { ...v, replaced: true });
  store();
}

/** Lock, "Remove from this browser", Delete account: the tab forgets every verdict. */
export function forgetVerdicts(): void {
  verdicts().clear();
  try {
    tabSession()?.removeItem(VERDICTS);
  } catch {}
}

/** Whether this browser may write the passkey: no read said otherwise, or the person chose to replace what it holds. */
export const mayWrite = (credentialId: string): boolean => {
  const v = verdictOf(credentialId);
  return v === null || v.write || v.replaced === true;
};

/**
 * The host's pointerBudget (core `Host.pointerBudget`): 0 for a passkey this browser may not write
 * (32.20: `write: false` and no "Replace" chosen), so core signs without a write; else what
 * capacity.ts learned.
 */
export const pointerBudgetFor = (credentialId: string): number => (mayWrite(credentialId) ? pointerBudget(credentialId) : 0);

// ---- What this browser last wrote to or took from each passkey ----

/** `name`: the value's name (it leaves the tag out); `bytes`: a SHA-256 of all of its bytes. `wrote`: this browser wrote it, else it took it from a read. */
export type LastValue = { name: string; bytes: string; wrote: boolean };

export function lastValueOf(credentialId: string): LastValue | null {
  try {
    const parsed = JSON.parse(readKey(`${LAST_VALUE_PREFIX}${credentialId}`) ?? 'null') as Partial<LastValue> | null;
    return parsed && typeof parsed.name === 'string' && typeof parsed.bytes === 'string' && typeof parsed.wrote === 'boolean' ? { name: parsed.name, bytes: parsed.bytes, wrote: parsed.wrote } : null;
  } catch {
    return null;
  }
}

export const noteLastValue = (credentialId: string, value: LastValue): void => writeKey(`${LAST_VALUE_PREFIX}${credentialId}`, JSON.stringify(value));

/** A write this browser sealed and the passkey took, once its commit was taken too. */
export type Wrote = { credentialId: string; keyCheck: Uint8Array; name: Uint8Array; bytes: string };

/**
 * After a committed write the passkey took: the value is this browser's last write, and a passkey with
 * no pin gets a provisional one (32.20, "This browser's first committed write to a passkey with no pin").
 */
export function noteWrote(wrote: Wrote): void {
  removeKey(`${REPLACED_PREFIX}${wrote.credentialId}`);
  noteLastValue(wrote.credentialId, { name: encodeBase64Url(wrote.name), bytes: wrote.bytes, wrote: true });
  const pin = pinOf(wrote.credentialId);
  const next = pinAfter(pin, { kind: 'wrote', mine: wrote.keyCheck });
  if (next !== pin && next !== null) savePin(wrote.credentialId, next);
}

// ---- How a passkey made here answers ----

/** A passkey made here whose creation reported only usb, nfc or ble transports: no other device can answer for it (C11). */
export const noteMadeHere = (credentialId: string, roaming: boolean): void => {
  if (roaming) writeKey(`${ROAMING_PREFIX}${credentialId}`, '1');
};
export const madeHereAsRoamingKey = (credentialId: string): boolean => readKey(`${ROAMING_PREFIX}${credentialId}`) === '1';

// ---- What this browser learned of its engine ----

/** A `rekey` happened here: a creation's key was not what reads return, so this browser no longer uses one (platform.ts `creationKeyIsTheReadKey`). */
export const noteCreationKeyDiffers = (): void => writeKey(CREATION_KEY_DIFFERS, '1');
export const creationKeyDiffers = (): boolean => readKey(CREATION_KEY_DIFFERS) === '1';
export const forgetCreationKeyBelief = (): void => removeKey(CREATION_KEY_DIFFERS);
