import type { Target } from './outcome';

/** The part of BroadcastChannel a store needs. Inject one to observe announcements. */
export interface ChangeChannel {
  postMessage(message: ChangeAnnouncement): void;
}

/** A committed change: which objects changed and their new revisions (MP-ARC-010). */
export type ChangeAnnouncement =
  | { database: 'studio'; projectId: string; projectRevision: number; changes: Change[] }
  | { database: 'collection'; revision: number; preferencesRevision: number; changes: Change[] };

export type Change = { target: Target; revision: number | null };

export const STUDIO_CHANNEL = 'manifest-studio-changes';
export const COLLECTION_CHANNEL = 'manifest-collection-changes';

/** Uses the injected channel, or a BroadcastChannel when the platform has one. */
export function channelFor(name: string, injected: ChangeChannel | null | undefined) {
  if (injected !== undefined) return { channel: injected, close: () => {} };
  if (typeof BroadcastChannel === 'undefined') return { channel: null, close: () => {} };
  const broadcast = new BroadcastChannel(name);
  return { channel: broadcast as ChangeChannel, close: () => broadcast.close() };
}
