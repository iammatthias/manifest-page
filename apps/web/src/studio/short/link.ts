// The link a short link holds: built by the export path Copy link uses, then verified here, so the
// keys, the expiry and the list secrets come from the link itself and not from local state.
import { inspectLink, type VerifiedLink } from '@manifest/protocol/v2';
import { listSecretsOf } from '../../short/crypto';
import type { ListSecrets } from '../../short/client';
import { AuthorCallError, type Author } from '../author';
import { editionLink, type EditionSource } from '../shelf';
import type { ShortPage } from './signer';

export type Exported = { link: string; verified: VerifiedLink; list: ListSecrets };

const inspected = (link: string, page: ShortPage) => inspectLink({ form: 'url', url: link }, { profile: page, readerOrigin: page.readerOrigin, now: Date.now() });

/** What `openItems` verifies a listed issue's link with. */
export async function verifiedFragment(fragment: string, page: ShortPage): Promise<VerifiedLink | null> {
  const inspection = await inspected(`${page.readerOrigin}/read#${fragment}`, page);
  return 'verified' in inspection ? inspection.verified : null;
}

/** The issue's link, or the one line that says why it has none. */
export async function exportedLink(author: Author, source: EditionSource, editionId: string, page: ShortPage): Promise<Exported | { why: string }> {
  let link: string | null;
  try {
    link = await editionLink(author, source, editionId);
  } catch (error) {
    if (error instanceof AuthorCallError && error.error.diagnosticCode === 'head-unsigned') return { why: 'Sign the publication first.' };
    // Core's words for an expired issue this browser dropped, and for one it still holds.
    if (error instanceof AuthorCallError && ['edition-expired', 'EXPIRED'].includes(error.error.diagnosticCode ?? '')) return { why: 'This issue has expired.' };
    throw error;
  }
  if (link === null) return { why: 'This issue is too long for a link, so it has no short link.' };
  const inspection = await inspected(link, page);
  if (inspection.status === 'expired') return { why: 'This issue has expired.' };
  if (inspection.status === 'rejected') throw inspection.error;
  return { link, verified: inspection.verified, list: await listSecretsOf(inspection.verified) };
}
