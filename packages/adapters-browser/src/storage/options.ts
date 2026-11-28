import type { ChangeChannel } from './announce';
import type { Closed, Migration } from './database';
import type { LocalId } from './local-data';

export interface StoreOptions {
  /** Defaults to globalThis.indexedDB. */
  factory?: IDBFactory;
  /** Defaults to a BroadcastChannel; null disables announcements. */
  channel?: ChangeChannel | null;
  /** Defaults to the current schema. Tests pass extra migrations. */
  migrations?: readonly Migration[];
  /** Told when the connection closed itself because another tab upgraded or deleted the database. Every later call fails STORAGE_UNAVAILABLE. */
  onClose?: (closed: Closed) => void;
  now?: () => string;
  newId?: () => LocalId;
}

/** Lowercase UUIDv4 from a cryptographically secure source (MP-LOC-001). */
export const newLocalId = () => crypto.randomUUID() as LocalId;
export const isoNow = () => new Date().toISOString();
