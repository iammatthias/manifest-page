/** The stable error codes of PROTOCOL.md section 9. */
export const ERROR_CODES = [
  'INVALID_TRANSPORT',
  'SIZE_LIMIT',
  'INVALID_GZIP',
  'INVALID_UTF8',
  'INVALID_JSON',
  'UNSUPPORTED_VERSION',
  'SCHEMA_INVALID',
  'INVALID_HASH',
  'INVALID_PROOF',
  'INVALID_AUTHORITY',
  'INVALID_SIGNATURE',
  'WRONG_ORIGIN',
  'CONTENT_POLICY_VIOLATION',
  'INVALID_ASSET',
  'MISSING_CONTENT',
  'CONTINUITY_UNVERIFIED',
  'BRANCH_CONFLICT',
  'STALE_PREPARATION',
  'INTERACTION_REQUIRED',
  'PASSKEY_CANCELLED',
  'CREDENTIAL_UNAVAILABLE',
  'STORAGE_QUOTA',
  'PROCESSING_LIMIT',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Recovery action identifiers. The specification requires one per error but defines none,
 * so these are this package's own vocabulary.
 */
export type Resolution =
  | 'request-new-copy'
  | 'request-complete-copy'
  | 'update-application'
  | 'export-as-file'
  | 'reduce-input'
  | 'retry';

const RESOLUTION: Partial<Record<ErrorCode, Resolution>> = {
  UNSUPPORTED_VERSION: 'update-application',
  MISSING_CONTENT: 'request-complete-copy',
  PROCESSING_LIMIT: 'retry',
};

/** A JSON pointer (RFC 6901) into the decoded bundle. */
export type FieldPath = string;

export class ProtocolError extends Error {
  readonly code: ErrorCode;
  readonly fieldPath: FieldPath | null;
  readonly retryable: boolean;
  readonly resolution: Resolution;

  constructor(code: ErrorCode, message: string, options: { fieldPath?: FieldPath; resolution?: Resolution } = {}) {
    super(message);
    this.name = 'ProtocolError';
    this.code = code;
    this.fieldPath = options.fieldPath ?? null;
    this.retryable = code === 'PROCESSING_LIMIT';
    this.resolution = options.resolution ?? RESOLUTION[code] ?? 'request-new-copy';
  }
}

export function fail(code: ErrorCode, message: string, fieldPath?: FieldPath): never {
  throw new ProtocolError(code, message, fieldPath === undefined ? {} : { fieldPath });
}

/** Appends each key to `path` as one escaped reference token. */
export const pointer = (path: FieldPath, ...keys: Array<string | number>) =>
  keys.reduce<string>((at, key) => `${at}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`, path);
