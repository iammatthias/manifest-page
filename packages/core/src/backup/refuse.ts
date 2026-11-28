/** The refusals project.import raises about a backup file, each pointing at /params/bytes. */
import { canonicalize, ProtocolError, type JsonValue } from '@manifest/protocol';
import { fromProtocol } from '../boundary';
import { ApiFailure, fail } from '../envelope';

export const AT_FILE = { fieldPath: '/params/bytes' } as const;
export const malformed = (diagnosticCode: string, message: string): never => fail('INVALID_ARGUMENT', message, { ...AT_FILE, diagnosticCode, resolution: 'request-new-copy' });
export const altered = (diagnosticCode: string, message: string): never => fail('INVALID_PROOF', message, { ...AT_FILE, diagnosticCode });
export const absent = (diagnosticCode: string, message: string): never => fail('MISSING_CONTENT', message, { ...AT_FILE, diagnosticCode });
export const same = (a: unknown, b: unknown) => canonicalize(a as JsonValue) === canonicalize(b as JsonValue);

/** Rethrows a protocol failure as the API error it maps to, pointing at the file. */
export async function verifying<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProtocolError) throw new ApiFailure({ ...fromProtocol(error), fieldPath: '/params/bytes' });
    throw error;
  }
}
