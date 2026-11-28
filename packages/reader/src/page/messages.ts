/**
 * Plain-language copy for every stable error the reader can show (PROTOCOL.md section 9,
 * MP-RDR-010). Each is one line on what happened; it never quotes received content. Verification
 * wording stays inside MP-SEC-006 and MP-RDR-003.
 */
import type { ErrorCode, Resolution } from '@manifest/protocol';
import { formatDate, type DateFormat } from './dom';

/** `title` has no full stop (the page adds its own); `action` is a short sentence on the next line. */
type Copy = { title: string; action?: string };

/** What happened, as the one line a failure view shows. */
const COPY: Partial<Record<ErrorCode, Copy>> = {
  INVALID_TRANSPORT: { title: 'This link is incomplete', action: 'Ask for the whole link.' },
  SIZE_LIMIT: { title: 'This issue is too large to open' },
  INVALID_GZIP: { title: 'This link is damaged', action: 'Ask for it again.' },
  INVALID_UTF8: { title: 'This link is damaged', action: 'Ask for it again.' },
  INVALID_JSON: { title: 'This link is damaged', action: 'Ask for it again.' },
  UNSUPPORTED_VERSION: { title: 'This issue needs a newer reader', action: 'Reload the page.' },
  SCHEMA_INVALID: { title: 'This link is damaged', action: 'Ask for it again.' },
  INVALID_HASH: { title: 'This issue was changed after it was signed' },
  INVALID_PROOF: { title: 'The signature does not cover this content' },
  INVALID_SIGNATURE: { title: 'The signature is not valid' },
  INVALID_AUTHORITY: { title: 'The signature is from a key this publisher does not list' },
  WRONG_ORIGIN: { title: 'This issue was signed for another site' },
  CONTENT_POLICY_VIOLATION: { title: 'This issue has content this page does not show' },
  INVALID_ASSET: { title: 'An image in this issue failed its checks' },
  MISSING_CONTENT: { title: 'Part of this issue is missing', action: 'Ask for the link again.' },
  PROCESSING_LIMIT: { title: 'Checking took too long' },
};

/** The title when an issue passed every check but could not be drawn. */
export const RENDER_FAILED = 'This issue could not be shown';

const FALLBACK: Copy = { title: 'This issue could not be opened' };

/** UNSUPPORTED_VERSION for a link or file older than this reader opens (MP2-002), not a newer one. */
const OLDER: Copy = { title: 'This link uses an older format', action: 'Ask the publisher for a new link.' };

export const errorCopy = ({ code, resolution }: { code: ErrorCode; resolution: Resolution }): Copy =>
  code === 'UNSUPPORTED_VERSION' && resolution === 'request-new-copy' ? OLDER : (COPY[code] ?? FALLBACK);

/** MP2-156: the whole page of an entry past its time, and what is announced for it. The date is in the reader's locale. */
export const expiredLine = (expiresAt: string, dates: DateFormat = {}) => `This issue expired on ${formatDate(expiresAt, dates)}.`;
