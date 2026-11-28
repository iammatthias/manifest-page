/**
 * The API version 1 call and result envelopes (MP-API-002, MP-API-003). Operation bodies throw
 * ApiFailure for expected failures; boundary.ts turns them into result envelopes.
 */

export const API_VERSION = 1;

export const API_ERROR_CODES = [
  'INVALID_ARGUMENT',
  'UNSUPPORTED_VERSION',
  'INVALID_ENCODING',
  'SIZE_LIMIT',
  'INVALID_PROOF',
  'UNSAFE_CONTENT',
  'MISSING_CONTENT',
  'INVALID_CURSOR',
  'STALE_REVISION',
  'STALE_PREPARATION',
  'REQUEST_CONFLICT',
  'AUTHORITY_FORK',
  'HISTORY_FORK',
  'INTERACTION_REQUIRED',
  'PASSKEY_CANCELLED',
  'PASSKEY_UNAVAILABLE',
  'CANCELLED',
  'STORAGE_QUOTA',
  'STORAGE_UNAVAILABLE',
  'IMPORT_CONFLICT',
  'PROCESSING_LIMIT',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export type LimitDetails = {
  resource: string;
  measured: number;
  allowed: number;
  unit: 'bytes' | 'characters' | 'pixels' | 'nodes' | 'levels' | 'records' | 'items' | 'milliseconds';
};

/** The schema's Error object. */
export type ApiError = {
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
  fieldPath: string | null;
  /** The protocol or storage code behind this failure (MP-API-025). */
  diagnosticCode: string | null;
  resolution: string | null;
  limitDetails: LimitDetails | null;
};

export type Request<Op extends string, Params> = { apiVersion: 1; operation: Op; requestId: string; params: Params };

export type Response<Op extends string, Data> =
  | { apiVersion: 1; operation: Op; requestId: string; ok: true; data: Data }
  | { apiVersion: 1; operation: Op; requestId: string; ok: false; error: ApiError };

const RETRYABLE: ReadonlySet<ApiErrorCode> = new Set([
  'PASSKEY_CANCELLED',
  'PASSKEY_UNAVAILABLE',
  'CANCELLED',
  'INTERACTION_REQUIRED',
  'STORAGE_QUOTA',
  'STORAGE_UNAVAILABLE',
  'PROCESSING_LIMIT',
]);

const RESOLUTION: Partial<Record<ApiErrorCode, string>> = {
  INVALID_ARGUMENT: 'correct-field',
  INVALID_ENCODING: 'request-new-copy',
  INVALID_PROOF: 'request-new-copy',
  UNSAFE_CONTENT: 'edit-source',
  MISSING_CONTENT: 'request-complete-copy',
  INVALID_CURSOR: 'restart-query',
  STALE_REVISION: 'reload',
  STALE_PREPARATION: 'prepare-again',
  REQUEST_CONFLICT: 'new-request-id',
  PASSKEY_CANCELLED: 'retry',
  PASSKEY_UNAVAILABLE: 'use-another-credential',
  STORAGE_QUOTA: 'free-space',
  STORAGE_UNAVAILABLE: 'retry',
  PROCESSING_LIMIT: 'reduce-input',
  INTERNAL_ERROR: 'retry',
};

type ErrorOptions = Partial<Pick<ApiError, 'fieldPath' | 'diagnosticCode' | 'resolution' | 'limitDetails' | 'retryable'>>;

export function apiError(code: ApiErrorCode, message: string, options: ErrorOptions = {}): ApiError {
  return {
    code,
    message,
    retryable: options.retryable ?? RETRYABLE.has(code),
    fieldPath: options.fieldPath ?? null,
    diagnosticCode: options.diagnosticCode ?? null,
    resolution: options.resolution ?? RESOLUTION[code] ?? null,
    limitDetails: options.limitDetails ?? null,
  };
}

/** Thrown by operation bodies for an expected failure; the boundary returns its error. */
export class ApiFailure extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
  }
}

export const fail = (code: ApiErrorCode, message: string, options: ErrorOptions = {}): never => {
  throw new ApiFailure(apiError(code, message, options));
};

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isLocalId = (value: unknown): value is string => typeof value === 'string' && UUID_V4.test(value);
