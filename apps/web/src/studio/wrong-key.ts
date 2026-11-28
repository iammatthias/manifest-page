// What home says after a read whose verdict is not an ordinary one (DESIGN 32.20, "What the person
// sees"): one line that names the problem, the line that nothing in this browser is lost where that is
// true, and the offers that lead out of it, in order. Hard rules: `key-changed` and `other-key` lead
// with "Back up" and "Add a new passkey" and never offer "Replace"; "Replace anyway" exists only under
// a confirmed pin over another key's check, behind one more step; no offer erases anything in one tap.
// The words follow factory/reference/style.md: no engine word (key check, pin, PRF, tag).
import type { Unread } from '@manifest/core';
import { NOTICE_TEXT } from './notices';
import type { Kept } from './verdicts';

/** `replace-anyway` opens its own step first (REPLACE_ANYWAY_STEP), then the ordinary Replace confirm. */
export type Offer = 'back-up' | 'add-passkey' | 'replace-anyway';
/** `safe`: this browser holds publications, and none of them is touched; the screen says so. */
export type WrongKey = { line: string; safe: boolean; offers: Offer[] };

/** The passkey gives no PRF in this browser (32.19 part 5), said before any passkey is made and in the account menu. */
export const NO_PRF_LINE = NOTICE_TEXT.cannotSave;

export const WRONG_KEY_TEXT = {
  keyChanged: 'This device no longer gets the key it used for your passkey’s saved copy.',
  otherKey: 'Studio cannot check this passkey’s saved copy on this device.',
  otherKeyNothing: 'Studio cannot check this passkey’s saved copy on this device. Open Studio on a device you have used before.',
  anotherKey: 'This passkey’s saved copy was made with another key.',
  noKey: 'This passkey gave Studio no key in this browser, so this browser cannot save to it.',
  throughAnother: 'This browser reached your passkey through another device. It can sign, and it cannot save to the passkey.',
  /** C2: an older format, read by a browser that holds nothing to put in its place. */
  olderNothingHeld: 'An older Studio saved to this passkey. Open Studio on a device that has your publications.',
} as const;

/** The line under each of them where this browser holds publications. */
export const NOTHING_LOST = 'Nothing in this browser is lost.';

/** The step in front of "Replace anyway"'s confirm. */
export const REPLACE_ANYWAY_STEP = 'Open Studio on another device first. If it cannot open this copy either, replace it.';

/** The offers' labels. */
export const OFFER_TEXT: Record<Offer, string> = { 'back-up': 'Back up', 'add-passkey': 'Add a new passkey', 'replace-anyway': 'Replace anyway' };

/**
 * The lines and offers for the last read's verdict, or null when home shows core's own line instead
 * (unread.ts, through PasskeyChoice.svelte) or nothing at all. `holds`: this browser holds a
 * publication. `unread`: why core keeps the copy `ahead`, if it does.
 */
export function wrongKeyOf(kept: Kept | null, { holds, unread }: { holds: boolean; unread: Unread | null }): WrongKey | null {
  if (kept === null || kept.replaced) return null;
  const shown = (line: string, offers: Offer[]): WrongKey => ({ line, safe: holds, offers });
  switch (kept.verdict) {
    case 'key-changed':
      return shown(WRONG_KEY_TEXT.keyChanged, ['back-up', 'add-passkey']);
    case 'other-key':
      return holds ? shown(WRONG_KEY_TEXT.otherKey, ['back-up', 'add-passkey']) : shown(WRONG_KEY_TEXT.otherKeyNothing, []);
    case 'no-key':
      return shown(WRONG_KEY_TEXT.noKey, ['back-up']);
    case 'empty':
      return kept.write ? null : shown(WRONG_KEY_TEXT.throughAnother, []);
    case 'unvouched':
      if (kept.replace === 'warned') return shown(WRONG_KEY_TEXT.anotherKey, ['back-up', 'replace-anyway']);
      if (unread === 'older-format' && !holds) return shown(WRONG_KEY_TEXT.olderNothingHeld, []);
      return null;
    case 'vouched':
    case 'rekey':
      return null;
  }
}

/** Whether core's line may offer "Replace": only where the last read's verdict offers it as today (32.20). With no verdict in this tab, none is offered. */
export const replaceOffered = (kept: Kept | null): boolean => kept !== null && (kept.replace === 'offer' || kept.replaced === true) && kept.verdict !== 'key-changed' && kept.verdict !== 'other-key';

/** The line an act shows when its read stopped the chain because this browser may not write the passkey (act.ts): the verdict's own line, else none. */
export const stoppedLine = (judged: Kept): string | null => (judged.write ? null : (wrongKeyOf(judged, { holds: true, unread: null })?.line ?? null));
