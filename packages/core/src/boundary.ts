/**
 * The one place failures become result envelopes. Protocol and storage codes map onto the
 * stable API codes of MP-API-025 and stay available as diagnosticCode.
 */
import type { Failure, Outcome } from './ports/store';
import { ProtocolError, type ErrorCode } from '@manifest/protocol';
import { API_VERSION, ApiFailure, apiError, fail, isLocalId, type ApiError, type ApiErrorCode, type Response } from './envelope';

/** MP-API-025, total over PROTOCOL.md section 9. */
export const PROTOCOL_TO_API: Readonly<Record<ErrorCode, ApiErrorCode>> = {
  INVALID_TRANSPORT: 'INVALID_ENCODING',
  INVALID_GZIP: 'INVALID_ENCODING',
  INVALID_UTF8: 'INVALID_ENCODING',
  INVALID_JSON: 'INVALID_ENCODING',
  SIZE_LIMIT: 'SIZE_LIMIT',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  SCHEMA_INVALID: 'INVALID_ARGUMENT',
  INVALID_HASH: 'INVALID_PROOF',
  INVALID_PROOF: 'INVALID_PROOF',
  INVALID_AUTHORITY: 'INVALID_PROOF',
  INVALID_SIGNATURE: 'INVALID_PROOF',
  WRONG_ORIGIN: 'INVALID_PROOF',
  CONTENT_POLICY_VIOLATION: 'UNSAFE_CONTENT',
  INVALID_ASSET: 'UNSAFE_CONTENT',
  MISSING_CONTENT: 'MISSING_CONTENT',
  // Continuity is normally an inspection result, never a failure; as an error it means a
  // predecessor is absent.
  CONTINUITY_UNVERIFIED: 'MISSING_CONTENT',
  BRANCH_CONFLICT: 'HISTORY_FORK',
  STALE_PREPARATION: 'STALE_PREPARATION',
  INTERACTION_REQUIRED: 'INTERACTION_REQUIRED',
  PASSKEY_CANCELLED: 'PASSKEY_CANCELLED',
  CREDENTIAL_UNAVAILABLE: 'PASSKEY_UNAVAILABLE',
  STORAGE_QUOTA: 'STORAGE_QUOTA',
  PROCESSING_LIMIT: 'PROCESSING_LIMIT',
};

export function fromProtocol(error: ProtocolError): ApiError {
  return apiError(PROTOCOL_TO_API[error.code], error.message, {
    diagnosticCode: error.code,
    fieldPath: error.fieldPath,
    resolution: error.resolution,
    retryable: error.retryable,
  });
}

export function fromStorage(failure: Failure): ApiError {
  switch (failure.kind) {
    case 'invalid':
      return apiError('INVALID_ARGUMENT', failure.invalid.reason.slice(0, 2048), { diagnosticCode: 'storage-input' });
    case 'conflict': {
      const { conflict } = failure;
      return apiError(conflict.code, `${conflict.target.object} ${conflict.reason.replaceAll('-', ' ')}`, {
        diagnosticCode: conflict.reason,
      });
    }
    case 'storage-error':
      return apiError(failure.error.code, `local storage ${failure.error.reason.replaceAll('-', ' ')}`, {
        diagnosticCode: failure.error.reason,
      });
  }
}

/** The value of an ok storage outcome; any other outcome becomes the operation's failure. */
export function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.kind === 'ok') return outcome.value;
  throw new ApiFailure(fromStorage(outcome));
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiFailure) return error.error;
  if (error instanceof ProtocolError) return fromProtocol(error);
  // Unexpected faults carry only a local reference, never content (MP-API-003).
  const name = error instanceof Error ? error.name : 'unknown';
  return apiError('INTERNAL_ERROR', 'unexpected local failure', { diagnosticCode: name.slice(0, 80) });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks the call envelope, runs the body on its params, and builds the result envelope. */
export async function respond<Op extends string, Data>(
  operation: Op,
  request: unknown,
  body: (params: unknown, requestId: string) => Promise<Data>,
): Promise<Response<Op, Data>> {
  const requestId = isRecord(request) && typeof request.requestId === 'string' ? request.requestId : '';
  const envelope = { apiVersion: API_VERSION, operation, requestId } as const;
  try {
    if (!isRecord(request)) return fail('INVALID_ARGUMENT', 'the call must be an object', { fieldPath: '' });
    const extra = Object.keys(request).find((key) => !['apiVersion', 'operation', 'requestId', 'params'].includes(key));
    if (extra !== undefined) fail('INVALID_ARGUMENT', 'unknown call member', { fieldPath: `/${extra}` });
    if (request.apiVersion !== API_VERSION) fail('UNSUPPORTED_VERSION', 'only API version 1 is supported', { fieldPath: '/apiVersion' });
    if (request.operation !== operation) fail('INVALID_ARGUMENT', `expected operation ${operation}`, { fieldPath: '/operation' });
    if (!isLocalId(requestId)) fail('INVALID_ARGUMENT', 'requestId must be a lowercase UUIDv4', { fieldPath: '/requestId' });
    return { ...envelope, ok: true, data: await body(request.params, requestId) };
  } catch (error) {
    return { ...envelope, ok: false, error: toApiError(error) };
  }
}
