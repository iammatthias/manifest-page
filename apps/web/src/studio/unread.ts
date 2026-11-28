// What home says when the passkey's copy is `ahead` (DESIGN 29.9, 29.5, 29.11): one line by why
// (`identity.read().unread`), and the choices that lead out of it. Nothing writes to the passkey
// until the person chooses: "Replace" and "Keep these" call value.overwrite, and the ordinary "Save"
// then writes; "Use the passkey's" removes Studio's data here and signs in again.
import type { Unread } from '@manifest/core';
import type { ShownKey } from './gate';
import { whenText } from './shelf';

/** The choices a line offers: Replace (after its confirm), Reload, Keep these, Use the passkey's. */
export type Choice = 'replace' | 'reload' | 'keep' | 'use-passkey';

/** `unrelated` keeps its "Open its newest link" chip on the publication, and Replace sits in the account menu. */
export const UNREAD_TEXT: Record<Exclude<Unread, 'unrelated'>, string> = {
  'newer-format': 'A newer Studio wrote to this passkey. Reload.',
  // 32.20 C2, the rollout: format 6 or 7 bytes from a build before the PRF key.
  'older-format': 'An older Studio saved to this passkey. Reload Studio on your other devices.',
  // The tag does not verify under this read's key, or the copy carries another key's check (32.19 part 2). The verdict's own line, when this tab read it, is shown instead (wrong-key.ts).
  unvouched: 'Studio cannot check this passkey’s saved copy.',
  // The passkey that was read is not active in the key history this browser holds.
  'passkey-retired': 'This passkey was removed. Use another of your passkeys.',
  unreadable: 'Studio cannot read what this passkey holds.',
  // Unlock checked the passkey against this publisher's keys, so the value alone is another's: as unreadable here.
  'another-publisher': 'Studio cannot read what this passkey holds.',
  diverged: 'Another device changed your passkeys.',
  // A list that leaves this passkey out is signed by a key of the list before it, which a retired key's holder also held: Studio cannot tell who made it.
  'retires-this-key': 'The list on your passkey leaves this passkey out.',
  // DESIGN 33.9, S1: the passkey's longer list names a passkey another account in this browser holds. Only a browser that holds two accounts meets it.
  'shared-key': 'Another publisher here uses this passkey. Use another browser profile for it.',
};

/**
 * What a line offers before the read's verdict is applied (PasskeyChoice.svelte takes "Replace" away
 * unless the verdict offers it, wrong-key.ts). Replace is withheld where this browser read a larger
 * value of ours than it may write (`canWrite`, capacity rule 6; bytes it could not read never withhold
 * it), and for a newer Studio until a reload was tried.
 */
export function choicesOf(unread: Unread, { canWrite, reloaded }: { canWrite: boolean; reloaded: boolean }): Choice[] {
  switch (unread) {
    case 'newer-format':
      return reloaded && canWrite ? ['reload', 'replace'] : ['reload'];
    case 'unreadable':
    case 'another-publisher':
    case 'unrelated':
    case 'unvouched':
    case 'older-format':
      return canWrite ? ['replace'] : [];
    case 'passkey-retired':
    case 'shared-key':
      return [];
    case 'diverged':
    case 'retires-this-key':
      return canWrite ? ['keep', 'use-passkey'] : ['use-passkey'];
  }
}

/** What the Replace confirm says is replaced. */
export function replacedText(unread: Unread, titles: readonly string[]): string {
  if (unread === 'unrelated' && titles.length > 0) return `The passkey’s ${titles.map((t) => `“${t}”`).join(', ')} is replaced by this browser’s.`;
  return 'What it holds is replaced by the publications in this browser.';
}

/** A key of a diverged history: its name here, else when it was added. */
export const keyText = (key: ShownKey, now = new Date()): string => key.name ?? (key.added ? `Added ${whenText(key.added, now)}` : 'Passkey');
