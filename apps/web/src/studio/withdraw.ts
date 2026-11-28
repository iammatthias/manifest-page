// What withdraws every passkey prompt this tab has prepared, for good (DESIGN 29.9, "Tabs"). When a
// newer build opens Studio's database, or another tab deletes it, this tab's connection closes
// (the store reports it) and nothing this tab prepared may reach the passkey: its value could be
// older than what the newer build writes. From then on every prompt is refused before the browser
// is asked (passkey.ts), and each screen disables its prepared buttons and shows one line.

/**
 * Why: a newer build took the database, Studio was removed from this browser in another tab, or the
 * account this tab is logged into locked (DESIGN 33.6: Lock or a switch elsewhere, or 30 minutes idle),
 * after which the tab reloads into the gate by itself (watch.ts).
 */
export type Withdrawal = 'updated' | 'removed' | 'locked';

export const WITHDRAWN_TEXT: Record<Withdrawal, string> = {
  updated: 'Studio was updated. Reload.',
  removed: 'Studio was removed from this browser. Reload.',
  locked: 'Locked.',
};

let withdrawal: Withdrawal | null = null;
const listeners = new Set<(why: Withdrawal) => void>();

/** Withdraws this tab's prompts. Only the first reason counts; a page load is the one way back. */
export function withdraw(why: Withdrawal): void {
  if (withdrawal) return;
  withdrawal = why;
  for (const listener of listeners) listener(why);
}

/** Why this tab's prompts are withdrawn, or null while they stand. */
export const withdrawn = (): Withdrawal | null => withdrawal;

/** Calls `listener` once the prompts are withdrawn, at once if they already are. Returns the unsubscribe. */
export function onWithdraw(listener: (why: Withdrawal) => void): () => void {
  if (withdrawal) {
    listener(withdrawal);
    return () => {};
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}
