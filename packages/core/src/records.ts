/** Reading a content record from a store, a preparation or a backup, whichever version wrote it. */
import { parseContentRecord, type ContentRecord } from '@manifest/protocol';
import { parseEditionRecord2, type EditionRecord2 } from '@manifest/protocol/v2';

/**
 * `parseContentRecord`, except that an edition may carry `expiresAt` (MP2-153), which version 1's
 * parser refuses as an unknown member. A version 1 edition has none and parses the same.
 */
export function parseStoredRecord(value: unknown, path = ''): Exclude<ContentRecord, { kind: 'edition' }> | EditionRecord2 {
  const kind = typeof value === 'object' && value !== null ? (value as { kind?: unknown }).kind : undefined;
  return kind === 'edition' ? parseEditionRecord2(value, path) : (parseContentRecord(value, path) as Exclude<ContentRecord, { kind: 'edition' }>);
}
