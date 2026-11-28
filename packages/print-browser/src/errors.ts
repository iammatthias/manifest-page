/** Print failures in the API `Error` shape (api.schema.json), including the host-side codes the engine never raises. */
import type { PrintErrorRecord } from '@manifest/print';

export type PrintApiErrorCode = PrintErrorRecord['code'] | 'INTERNAL_ERROR' | 'INTERACTION_REQUIRED' | 'STALE_PREPARATION' | 'UNSUPPORTED_VERSION';
export type PrintApiError = Omit<PrintErrorRecord, 'code'> & { code: PrintApiErrorCode };

const RETRYABLE = new Set<PrintApiErrorCode>(['CANCELLED', 'PROCESSING_LIMIT', 'INTERNAL_ERROR', 'INTERACTION_REQUIRED']);

export function apiError(code: PrintApiErrorCode, message: string, extra: Partial<Omit<PrintApiError, 'code' | 'message'>> = {}): PrintApiError {
  return { code, message, retryable: RETRYABLE.has(code), fieldPath: null, diagnosticCode: null, resolution: null, limitDetails: null, ...extra };
}
