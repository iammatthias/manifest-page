// What this browser knows of each passkey made here (DESIGN 33.1, 33.5, 33.7): the project a creation
// here committed, the name it was made with, and its user handle. Written at the creation and its commit
// only, so no file, key history, value or link can set any of it. Delete account and a retirement ask the
// device about a passkey only when this browser made it for that account (`mayAsk`, H1).
import { PASSKEY_PREFIX, readKey, studioStorage, writeKey } from './local-keys';

export type PasskeyNote = { made?: string; name?: string; handle?: string };

export function passkeyNote(credentialId: string): PasskeyNote {
  try {
    return JSON.parse(readKey(PASSKEY_PREFIX + credentialId) ?? '{}') as PasskeyNote;
  } catch {
    return {};
  }
}

/** Adds to what this browser knows of the passkey: its name and handle at its creation, its account once that creation commits. */
export const notePasskey = (credentialId: string, note: PasskeyNote): void => writeKey(PASSKEY_PREFIX + credentialId, JSON.stringify({ ...passkeyNote(credentialId), ...note }));

/** 33.7, H1: whether Delete account or a retirement in `projectId` may ask the device to delete this passkey. */
export const mayAsk = (credentialId: string, projectId: string): boolean => passkeyNote(credentialId).made === projectId;

/**
 * The name a new passkey takes (33.5): the publisher's name typed here, with " · 2", or the next free
 * number, when this browser already gave that name to a passkey of another account or to one whose
 * creation never committed, so the sheet never shows two of this browser's publishers under one name.
 * `projectId`: the account a passkey is added to, whose own name is free; null for a new account.
 * `own`: the credential ids that account's history names, whose names are its own though made elsewhere.
 */
export function freeName(wanted: string, projectId: string | null, own: ReadonlySet<string> = new Set()): string {
  const storage = studioStorage();
  const taken = new Set<string>();
  try {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage!.key(i);
      if (!key?.startsWith(PASSKEY_PREFIX)) continue;
      const credentialId = key.slice(PASSKEY_PREFIX.length);
      const note = passkeyNote(credentialId);
      if (note.name && (projectId === null || (note.made !== projectId && !own.has(credentialId)))) taken.add(note.name);
    }
  } catch {}
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted} · ${n}`;
  return name;
}

