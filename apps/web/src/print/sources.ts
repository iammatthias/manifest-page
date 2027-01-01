/** The bridge from the reader's check to print (MP-PRT-001): only editions whose every record passed. */
import type { EditionSource } from '@manifest/print';
import type { PublicationRecord } from '@manifest/protocol';
import { standsAlone } from '@manifest/reader/standalone';
import { heldEdition, type Opened } from '@manifest/reader/verify';

/**
 * Every edition the check accepted, as print sources bound to the signed state they came under: the
 * link's author head (the print binding names it snapshotHash). Print reads a publication's title and
 * branding, which its PublicationRecord type shares with the link's record.
 */
export function editionSources(opened: Opened): EditionSource[] {
  return opened.available.flatMap((editionHash) => {
    const held = heldEdition(opened, editionHash);
    if (!held) return [];
    const { edition, document, assets } = held;
    const size = opened.publications.find((entry) => entry.publicationId === edition.publicationId)?.editions;
    return [{ binding: { snapshotHash: opened.stateHash, editionHash, documentHash: edition.documentHash }, edition, publication: held.publication as unknown as PublicationRecord, alone: standsAlone(size, held.publication.title, edition.title), document, assets }];
  });
}
