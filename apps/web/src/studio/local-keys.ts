// Every localStorage key Studio writes on its own origin, in one place, so the code that writes a key
// and the code that removes everything from this browser (forget.ts) cannot drift apart. The reader
// host is another origin; nothing here can reach its data.

import { USAGE_QUEUE_KEY, USAGE_QUEUE_PREFIX } from '../usage/report';

/** The draft that was open last in each account (per project id, DESIGN 33.1), so the next visit to /write opens it again. */
export const LAST_DRAFT_PREFIX = 'manifest.studio.last-draft.';
/** The publication the writer published to last in each account (per project id), preselected when a draft could go to several. */
export const LAST_PUBLICATION_PREFIX = 'manifest.studio.last-publication.';
/** The publications this account made for an issue without one (standalone.ts, DESIGN 34.8), per project id: public ids. */
export const STANDALONE_PREFIX = 'manifest.studio.standalone.';
/** An account's own key under `prefix`. */
export const accountKey = (prefix: string, projectId: string): string => prefix + projectId;
/** The builds before DESIGN 33 kept one of each per browser: the first load moves them to the one account, or drops them (accounts.ts `firstLoad`). */
export const LAST_DRAFT = 'manifest.studio.last-draft';
export const LAST_PUBLICATION = 'manifest.studio.last-publication';
/** What the browser answered when Studio asked to keep its storage. */
export const PERSISTENCE_ANSWER = 'manifest.persistence-answer';
/** Starting a publication in progress, per project: the name, look and step reached. */
export const PENDING_START_PREFIX = 'manifest.studio.start.';
export const pendingStartKey = (projectId: string) => `${PENDING_START_PREFIX}${projectId}`;

/** Whether a credential holds a large blob (passkey-value.ts), per credential id: public, as the id is. */
export const LARGE_BLOB_PREFIX = 'manifest.studio.large-blob.';

/** What each passkey's large blob has been seen to take (capacity.ts), per credential id: public, as the id is. */
export const CAPACITY_PREFIX = 'manifest.studio.blob-capacity.';

/** The most bytes a passkey write may carry in this browser, once it refused a whole request over a larger one (capacity.ts): public, a number. */
export const BLOB_WRITE_LIMIT = 'manifest.studio.blob-write-limit';

/** The key check this browser keeps for each passkey (pin.ts, DESIGN 32.20), per credential id: public, as the id is. Cleared by prefix (`removeAllPins`; forget.ts lists prefixed keys the same way). */
export const PIN_PREFIX = 'manifest:pin:';

/** A passkey this browser made as a roaming key (its creation here reported only usb, nfc or ble), per credential id: the passkey's own authenticator answers it (DESIGN 32.20 C11, verdicts.ts). */
export const ROAMING_PREFIX = 'manifest.studio.roaming.';

/** What this browser last wrote to or took from each passkey (verdicts.ts): the value's name and a SHA-256 of all its bytes, per credential id. Public, as the value is. */
export const LAST_VALUE_PREFIX = 'manifest.studio.last-value.';

/** The bytes a person chose to replace on each passkey (verdicts.ts `noteReplaced`): a SHA-256 of all of them, per credential id, kept until a write of this browser's is committed there. Public, as the value is. */
export const REPLACED_PREFIX = 'manifest.studio.replaced.';

/** A read here gave another key than a creation here did (a `rekey`): this browser no longer uses a creation's key for the first write (platform.ts `creationKeyIsTheReadKey`). */
export const CREATION_KEY_DIFFERS = 'manifest.studio.creation-key-differs';

/** The builds before DESIGN 33 kept the dismissal of a prompt to add a second passkey. Nothing reads it: the first load drops it. */
export const SECOND_PASSKEY_DISMISSED = 'manifest.studio.second-passkey-dismissed';

/**
 * sessionStorage: what came with the passkey at the last sign-in or unlock (gate.ts, passkey-value.ts
 * `Came`), for home to say once.
 */
export const PASSKEY_VALUE = 'manifest.studio.passkey-value';

/** sessionStorage: the last verdict of a read of each passkey in this tab (verdicts.ts), so a reload still knows what this browser may write. */
export const VERDICTS = 'manifest.studio.verdicts';

/** sessionStorage: the PASSKEY_VALUE home has already shown, so its news is said once per session. */
export const PASSKEY_VALUE_SHOWN = 'manifest.studio.passkey-value-shown';

/** The writer was told once that a publication opened from a link may not hold editions published after it. Version 2. */
export const ADOPT_WARNED = 'manifest.studio.adopt-warned';


/** sessionStorage: "Reload" was pressed on "A newer Studio wrote to this passkey", so the next view also offers Replace (unread.ts). */
export const RELOAD_TRIED = 'manifest.studio.reload-tried';

/** sessionStorage: one line the gate leaves for home to say once after a login: what became of a backup that waited on it (DESIGN 33.4). */
export const GATE_NOTE = 'manifest.studio.gate-note';

/** sessionStorage: Studio was just removed from this browser; the gate says so once, on the next page load (RemoveDialog.svelte, write.ts). */
export const REMOVED = 'manifest.studio.removed';

/** What this browser knows of each passkey made here, per credential id (passkey-note.ts, DESIGN 33.1): the account its creation committed, its name and its user handle. */
export const PASSKEY_PREFIX = 'manifest.studio.passkey.';
/** Per project id (accounts.ts, DESIGN 33.6): the account's last activity and its name here. */
export const ACCOUNT_PREFIX = 'manifest.studio.account.';
/** Per project id (accounts.ts, DESIGN 33.6): the account's last Lock, in a key of its own that only a Lock writes. */
export const LOCKS_PREFIX = 'manifest.studio.locks.';

/** The one per browser that the builds before DESIGN 33 kept, and the first load moves or drops. */
export const LEGACY_KEYS = [LAST_DRAFT, LAST_PUBLICATION, SECOND_PASSKEY_DISMISSED, USAGE_QUEUE_KEY] as const;

/** The fixed keys: facts about this browser or its engine, not about an account. Keys under the prefixes are found by listing. */
export const STUDIO_KEYS = [PERSISTENCE_ANSWER, ADOPT_WARNED, BLOB_WRITE_LIMIT, CREATION_KEY_DIFFERS, ...LEGACY_KEYS] as const;

/** The short links this account made here, each with its issue key (DESIGN 34.6, short/kept.ts), per project id, then `.` and the link's words: one key each. */
export const SHORT_LINKS_PREFIX = 'manifest.studio.short-links.';

/** Keys of one account, each its prefix and the project id (DESIGN 33.1), some with `.` and more after it. Removing the account takes them (accounts.ts `sweepAccount`). */
export const PROJECT_PREFIXES = [PENDING_START_PREFIX, ACCOUNT_PREFIX, LOCKS_PREFIX, LAST_DRAFT_PREFIX, LAST_PUBLICATION_PREFIX, STANDALONE_PREFIX, USAGE_QUEUE_PREFIX, SHORT_LINKS_PREFIX] as const;
/** Keys of one passkey, each its prefix and the credential id. A credential belongs to one account here (S1, DESIGN 33.9). */
export const CREDENTIAL_PREFIXES = [LARGE_BLOB_PREFIX, CAPACITY_PREFIX, PIN_PREFIX, ROAMING_PREFIX, LAST_VALUE_PREFIX, REPLACED_PREFIX, PASSKEY_PREFIX] as const;
/** The prefixes whose keys are found by listing: every one is Studio's own and goes with "Remove everything from this browser" (forget.ts). */
export const STUDIO_PREFIXES = [...PROJECT_PREFIXES, ...CREDENTIAL_PREFIXES] as const;

/** localStorage, or null where the browser blocks it (the getter itself can throw). */
export function studioStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readKey(key: string): string | null {
  try {
    return studioStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeKey(key: string, value: string): void {
  try {
    studioStorage()?.setItem(key, value);
  } catch {}
}

export function removeKey(key: string): void {
  try {
    studioStorage()?.removeItem(key);
  } catch {}
}
