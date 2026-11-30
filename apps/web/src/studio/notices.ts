// What home says beyond its lists (DESIGN 27.5): a few short lines at the top, and on a publication
// the one action it waits for. Worked out from what came with the passkey at the gate
// (passkey-value.ts), the shelf, and the passkey's copy (identity.read).
import type { CopyState } from '@manifest/core';
import type { Came } from './passkey-value';
import type { ShelfPublication } from './shelf';

/** A line at the top of home: news from the last read, a passkey that carried nothing, or a copy to save. */
export type HomeLine = 'updated' | 'none' | 'save';

export const LINE_TEXT: Record<Exclude<HomeLine, 'save'>, string> = {
  updated: 'Updated from another browser',
  none: 'Open one of your links, or restore a backup.',
};

export const NOTICE_TEXT = {
  sign: 'Sign',
  /** This browser's signed settings were replaced by another browser's head and are kept here: signing applies them again. */
  signAgain: 'Sign again',
  save: 'Save',
  needs: 'Open its newest link',
  /** The passkey cannot carry issues to another device (`carryOf`, owner 2026-11-30): what stays here, and the way to move it. */
  unsupported: 'Your issues and drafts stay in this browser. Back up to move them.',
  /** The other half, said where a passkey is made or listed: publishing works on every device that has it. */
  publishes: 'Any device with this passkey publishes as the same publisher.',
  /** MP2-193 rule 6: this browser read a larger value than it may write. */
  cannotSave: 'This browser cannot save to your passkey. Keep a backup.',
  fork: (from: number, to: number) => `No. ${from} is now No. ${to}`,
} as const;

/**
 * `sign`: settings here differ from what the head names (a rename, an expiry default, or settings a
 * read kept because another browser's head did not carry them) and wait for a signature. A head that
 * only lacks its proof (`signed: false`, 27.4) is not one: its share buttons sign it on first use.
 */
export type PublicationAction = 'sign' | null;

export const actionOf = ({ log }: Pick<ShelfPublication, 'log'>): PublicationAction => (log?.settingsWait ? 'sign' : null);

export type NoticeInput = {
  came: Came | null;
  /** True once this session's `updated` line has been shown: it is news, said once. */
  seen: boolean;
  publications: readonly ShelfPublication[];
  /** The passkey's copy against this browser (identity.read), or null before it is read. */
  copy: CopyState | null;
};

export function homeLines({ came, seen, publications, copy }: NoticeInput): HomeLine[] {
  const lines: HomeLine[] = [];
  if (copy === 'stale') lines.push('save');
  if (came?.kind === 'identity' && came.changed && !seen) lines.push('updated');
  if (came?.kind === 'none' && came.via === 'sign-in' && publications.length === 0) lines.push('none');
  return lines;
}
