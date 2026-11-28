// Which ceremony core holds in each of its slots, as this tab saw them handed out. Core keeps one
// ceremony per kind and publication (per passkey, for a save), and a newer prepare replaces the
// older (packages/core/src/v2/sign.ts `hold`). A tap on a replaced ceremony would write the passkey
// and then be refused at commit (release review S3), so nothing prompts for one: the bridge refuses
// it before its review, and each screen disarms the button that held it.
import type { Ceremony } from '@manifest/core';

/** Core's slots: a delete ceremony (a sign that names the entry it deletes) has its own, beside the publication's "Sign". */
const slotOf = (ceremony: Ceremony) => `${ceremony.kind === 'sign' && ceremony.deletes ? 'delete' : ceremony.kind}:${ceremony.publicationId ?? ceremony.credentialId}`;

const held = new Map<string, string>();
const listeners = new Set<(replaced: string) => void>();

/** Records the ceremony a prepare's response carries, if any, and tells listeners which one it replaced. */
export function observe(response: unknown): void {
  const data = typeof response === 'object' && response !== null && (response as { ok?: unknown }).ok === true ? (response as { data?: unknown }).data : null;
  const ceremony = typeof data === 'object' && data !== null ? (data as { ceremony?: Ceremony | null }).ceremony : null;
  if (!ceremony || typeof ceremony.ceremonyId !== 'string') return;
  const slot = slotOf(ceremony);
  const before = held.get(slot);
  held.set(slot, ceremony.ceremonyId);
  if (before !== undefined && before !== ceremony.ceremonyId) for (const listener of listeners) listener(before);
}

/** Whether `ceremony` is the one core holds in its slot, as far as this tab has seen. */
export const current = (ceremony: Ceremony): boolean => held.get(slotOf(ceremony)) === ceremony.ceremonyId;

/** Calls `listener` with the id of each ceremony a newer prepare replaces. Returns the unsubscribe. */
export function onReplaced(listener: (replaced: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- Another tab ----

const elsewhere = new Set<() => void>();

/**
 * Called with each change another tab of this browser commits (write.ts hands the store a
 * BroadcastChannel and listens on that same object, which never hears its own tab's commits).
 * Every ceremony this tab prepared may now be built on what moved.
 */
export function changedElsewhere(): void {
  for (const listener of elsewhere) listener();
}

/** Calls `listener` when another tab commits a change. Returns the unsubscribe. */
export function onChangedElsewhere(listener: () => void): () => void {
  elsewhere.add(listener);
  return () => elsewhere.delete(listener);
}

// ---- The session ----

const sessionListeners = new Set<() => void>();

/** The session changed, here or in another tab (write.ts). Nothing is withdrawn for it: each tap checks the session (act.ts). */
export function sessionChanged(): void {
  for (const listener of sessionListeners) listener();
}

/** Calls `listener` when the session changes. Returns the unsubscribe. */
export function onSessionChanged(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

// ---- A script's commit ----

const settledListeners = new Set<() => void>();

/**
 * Called when a script's commit over the bridge has answered, or its review was declined: a screen
 * that dropped a ceremony the script's prepare replaced may prepare its own again without taking
 * the script's away first.
 */
export function bridgeSettled(): void {
  for (const listener of settledListeners) listener();
}

/** Calls `listener` when a script's commit has answered. Returns the unsubscribe. */
export function onBridgeSettled(listener: () => void): () => void {
  settledListeners.add(listener);
  return () => settledListeners.delete(listener);
}

// ---- A publication a dialog holds ----

const claimed = new Set<string>();

/**
 * A publication's settings are open: they hold its "Sign", so home prepares none for it until they close. Core keeps one per
 * publication, and home lists again on every change of the session, the dialog's own read among them. Returns the release.
 */
export function claim(publicationId: string): () => void {
  claimed.add(publicationId);
  return () => claimed.delete(publicationId);
}

/** Whether the settings of `publicationId`, or with no id of any publication, are open (home's "Save" can sign a waiting rename, in the same slot). */
export const isClaimed = (publicationId?: string): boolean => (publicationId === undefined ? claimed.size > 0 : claimed.has(publicationId));
