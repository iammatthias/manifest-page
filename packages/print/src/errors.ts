/**
 * Structured failures in the shape of the API `Error` record (api.schema.json). The engine
 * throws these only for requests it cannot compose at all; an unfit layout is a blocked
 * result with diagnostics, not an error.
 */
export type PrintErrorCode =
  | 'INVALID_ARGUMENT'
  | 'SIZE_LIMIT'
  | 'MISSING_CONTENT'
  | 'UNSAFE_CONTENT'
  | 'CANCELLED'
  | 'PROCESSING_LIMIT';

export type LimitUnit = 'bytes' | 'characters' | 'pixels' | 'nodes' | 'levels' | 'records' | 'items' | 'milliseconds';
export type LimitDetails = { resource: string; measured: number; allowed: number; unit: LimitUnit };

export type PrintErrorRecord = {
  code: PrintErrorCode;
  message: string;
  retryable: boolean;
  fieldPath: string | null;
  diagnosticCode: string | null;
  resolution: string | null;
  limitDetails: LimitDetails | null;
};

export class PrintError extends Error {
  readonly record: PrintErrorRecord;
  /** For MISSING_CONTENT: the hashes the caller must supply. */
  readonly missingHashes: readonly string[];

  constructor(record: Partial<PrintErrorRecord> & Pick<PrintErrorRecord, 'code' | 'message'>, missingHashes: readonly string[] = []) {
    super(record.message);
    this.name = 'PrintError';
    this.record = {
      retryable: false,
      fieldPath: null,
      diagnosticCode: null,
      resolution: null,
      limitDetails: null,
      ...record,
    };
    this.missingHashes = missingHashes;
  }

  get code(): PrintErrorCode {
    return this.record.code;
  }

  get diagnosticCode(): string | null {
    return this.record.diagnosticCode;
  }
}

export const invalid = (diagnosticCode: string, message: string, fieldPath: string | null = null): never => {
  throw new PrintError({ code: 'INVALID_ARGUMENT', message, diagnosticCode, fieldPath });
};

export const overLimit = (
  code: 'SIZE_LIMIT' | 'PROCESSING_LIMIT',
  resource: string,
  measured: number,
  allowed: number,
  unit: LimitUnit,
  message: string,
): never => {
  throw new PrintError({
    code,
    message,
    diagnosticCode: code === 'SIZE_LIMIT' ? 'RESOURCE_LIMIT' : 'PROCESSING_LIMIT',
    limitDetails: { resource, measured, allowed, unit },
    resolution: code === 'PROCESSING_LIMIT' ? 'choose-larger-format-or-shorten' : null,
  });
};
