import { ShapeError } from './shape';

/** The object a revision guard protects. */
export type Target =
  | { object: 'project'; projectId: string }
  | { object: 'publisher'; projectId: string }
  | { object: 'publication'; projectId: string; publicationId: string }
  | { object: 'identity'; projectId: string }
  | { object: 'draft'; projectId: string; draftId: string }
  | { object: 'record'; hash: string }
  | { object: 'receipt'; projectId: string; requestId: string }
  | { object: 'preparation'; projectId: string; preparationId: string }
  | { object: 'snapshot'; projectId: string; snapshotHash: string }
  | { object: 'collection' }
  | { object: 'preferences' }
  | { object: 'item'; itemId: string };

export type Conflict =
  /** API STALE_REVISION. actual is null when the object does not exist. */
  | { code: 'STALE_REVISION'; reason: 'stale-revision'; target: Target; expected: number | null; actual: number | null }
  /** A referenced object is absent, so the write would orphan data. */
  | { code: 'STALE_REVISION'; reason: 'missing'; target: Target }
  /** The project already holds a different publisher (MP-LOC-001: one per project). */
  | { code: 'STALE_REVISION'; reason: 'occupied'; target: Target; publisherId: string }
  /** The key history names a key id or a credential id another held publisher's names (DESIGN 33.9, S1). It does not say which. */
  | { code: 'STALE_REVISION'; reason: 'shared-key'; target: Target }
  /** Same claimed hash, different bytes (MP-CAT-005). */
  | { code: 'INVALID_PROOF'; reason: 'record-mismatch'; target: Target }
  /** A requestId already committed another preparation (API REQUEST_CONFLICT). */
  | { code: 'REQUEST_CONFLICT'; reason: 'request-reused'; target: Target; preparationId: string }
  /** A preparation binding no longer matches (API STALE_PREPARATION). */
  | { code: 'STALE_PREPARATION'; reason: 'stale-preparation'; target: Target }
  /** The author row moved after a signature was built on it (DESIGN 22.7): sign again. */
  | { code: 'STALE_PREPARATION'; reason: 'identity-moved'; target: Target };

export type StorageError =
  | { code: 'STORAGE_QUOTA'; reason: 'quota-exceeded'; detail: string }
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'unavailable'; detail: string }
  /** Another tab holds an older connection open, so the schema upgrade cannot start. */
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'blocked'; detail: string }
  /** The connection closed, for instance because another tab upgraded the schema. Reopen. */
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'closed'; detail: string }
  /** The database was written by a newer schema than this code knows. Data is untouched. */
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'newer-schema'; supportedVersion: number; foundVersion: number | null }
  /** A migration failed and rolled back. The previous schema and data remain. */
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'migration-failed'; fromVersion: number; toVersion: number; detail: string }
  /** A stored value does not match its shape. Nothing was replaced. */
  | { code: 'STORAGE_UNAVAILABLE'; reason: 'damaged'; store: string; path: string; expected: string }
  | { code: 'INTERNAL_ERROR'; reason: 'transaction-failed'; detail: string };

/** Input that contradicts itself, such as a certificate for a different publisher. */
export type Invalid = { code: 'INVALID_ARGUMENT'; reason: string };

export type Outcome<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'conflict'; conflict: Conflict }
  | { kind: 'storage-error'; error: StorageError }
  | { kind: 'invalid'; invalid: Invalid };

export type Failure = Exclude<Outcome<never>, { kind: 'ok' }>;

export const ok = <T>(value: T): Outcome<T> => ({ kind: 'ok', value });
export const conflict = (value: Conflict): Failure => ({ kind: 'conflict', conflict: value });
export const storageError = (error: StorageError): Failure => ({ kind: 'storage-error', error });
export const invalid = (reason: string): Failure => ({ kind: 'invalid', invalid: { code: 'INVALID_ARGUMENT', reason } });

export const stale = (target: Target, expected: number | null, actual: number | null): Failure =>
  conflict({ code: 'STALE_REVISION', reason: 'stale-revision', target, expected, actual });

/** Raised inside a transaction body when a disk value fails its shape. */
export class DamagedValue extends Error {
  constructor(readonly store: string, readonly cause: ShapeError) {
    super(cause.message);
  }
}

const nameOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string' ? error.name : '';

/** Map an IndexedDB or DOM failure to a recoverable storage error. Messages carry no content. */
export function classify(error: unknown): StorageError {
  if (error instanceof DamagedValue) {
    return { code: 'STORAGE_UNAVAILABLE', reason: 'damaged', store: error.store, path: error.cause.path, expected: error.cause.expected };
  }
  const name = nameOf(error);
  const detail = name || 'unknown failure';
  switch (name) {
    case 'QuotaExceededError':
      return { code: 'STORAGE_QUOTA', reason: 'quota-exceeded', detail };
    case 'InvalidStateError':
      return { code: 'STORAGE_UNAVAILABLE', reason: 'closed', detail };
    case 'UnknownError':
    case 'SecurityError':
    case 'InvalidAccessError':
      return { code: 'STORAGE_UNAVAILABLE', reason: 'unavailable', detail };
    default:
      return { code: 'INTERNAL_ERROR', reason: 'transaction-failed', detail };
  }
}

/** Checks a value built from caller input against its stored shape before it is written. */
export function checkInput(shape: { parse(value: unknown): unknown }, value: unknown): Failure | null {
  try {
    shape.parse(value);
    return null;
  } catch (error) {
    if (error instanceof ShapeError) return invalid(error.message);
    throw error;
  }
}
