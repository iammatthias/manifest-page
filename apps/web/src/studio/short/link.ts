// The link a short link holds: built by the export path Copy link uses, then verified here, so the
// keys, the expiry and the list secrets come from the link itself and not from local state.
import { inspectLink, type VerifiedLink } from '@manifest/protocol/v2';
import { linkPolicy, verifiedLinkOf } from '@manifest/reader';
import { listSecretsOf } from '@manifest/short/crypto';
import type { ListSecrets } from '@manifest/short/client';
import { AuthorCallError, type Author } from '../author';
import { editionLink, type EditionSource } from '../shelf';
import type { ShortPage } from './signer';

/** `shown` is false when the reader refuses the issue's content: a list would not show it. */
export type Exported = { link: string; verified: VerifiedLink; shown: boolean; list: ListSecrets };

/** The reader's own check of a link that an item of a list holds, for `openItems`. */
export const verifierOf = (page: ShortPage) => (fragment: string) => verifiedLinkOf(`${page.readerOrigin}/read#${fragment}`, { profile: page, now: Date.now() });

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
  const inspection = await inspectLink({ form: 'url', url: link }, { profile: page, readerOrigin: page.readerOrigin, now: Date.now(), contentPolicy: linkPolicy() });
  if (inspection.status === 'expired') return { why: 'This issue has expired.' };
  if (inspection.status === 'rejected') throw inspection.error;
  return { link, verified: inspection.verified, shown: inspection.status === 'verified', list: await listSecretsOf(inspection.verified) };
}
