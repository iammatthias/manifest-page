/**
 * Building version 2 links from a publisher's own records: the log's tree, the head to sign, the
 * entry's inclusion path. Pure, and checked only as far as a builder needs: the verifier
 * (link.ts) is what decides validity. linkOf in link.ts builds the link itself.
 */
import { decodeBase64Url, encodeBase64Url } from '../base64url';
import type { AssetRecord, Digest, DocumentRecord, SourceRecord, Timestamp } from '../records';
import { LIMITS2 } from './limits';
import { fullTree, type FullTree } from './tree';
import { deletedDigest, recordHash2, REVISION_MAX, type EditionRecord2, type Head, type PublicationRecord2 } from './types';

/** One published edition with the records that show it. */
export type PublishedEdition = {
  edition: EditionRecord2;
  document: DocumentRecord;
  assets: readonly AssetRecord[];
  /** The edition's own PublicationRecord (MP2-012). */
  publication: PublicationRecord2;
  source?: SourceRecord | null | undefined;
};

/** A publication's whole log as its publisher holds it: editions 1..size in order and their tree. */
export type PublicationLog = { size: number; editions: readonly EditionRecord2[]; hashes: readonly Digest[]; tree: FullTree };

/**
 * The log of `editions`, which must be sequences 1..n of one publication, each `previous` naming the
 * one before (MP2-015, MP2-023). Throws RangeError otherwise: a builder's input is the publisher's own.
 */
export async function publicationLog(editions: readonly EditionRecord2[]): Promise<PublicationLog> {
  if (editions.length > LIMITS2.headSize) throw new RangeError(`a publication holds at most ${LIMITS2.headSize} editions`);
  const hashes: Digest[] = [];
  for (const [i, edition] of editions.entries()) {
    if (edition.sequence !== i + 1) throw new RangeError(`edition at leaf ${i} has sequence ${edition.sequence}`);
    if (edition.previous !== (hashes[i - 1] ?? null)) throw new RangeError(`edition ${edition.sequence} does not name the edition before it`);
    if (i > 0 && (edition.publisherId !== editions[0]!.publisherId || edition.publicationId !== editions[0]!.publicationId)) {
      throw new RangeError(`edition ${edition.sequence} belongs to another publication`);
    }
    hashes.push(await recordHash2(edition));
  }
  return { size: editions.length, editions, hashes, tree: await fullTree(hashes.map(decodeBase64Url)) };
}

/**
 * The unsigned head over a log (MP2-120). An identity key signs it with epoch 0 (DESIGN 29.10).
 * `deleted` is every deleted edition hash of the publication, in any order: the head names their
 * digest when there is one (MP2-201). Left out, none is deleted. RangeError for a revision over REVISION_MAX.
 */
export async function headOf(input: { publication: PublicationRecord2; revision: number; log: Pick<PublicationLog, 'size' | 'tree'>; createdAt: Timestamp; deleted?: readonly Digest[] }): Promise<Head> {
  const deleted = input.deleted ?? [];
  if (!Number.isSafeInteger(input.revision) || input.revision < 1 || input.revision > REVISION_MAX) throw new RangeError(`a head's revision is 1 to ${REVISION_MAX}`);
  return {
    v: 2,
    kind: 'head',
    publisherId: input.publication.publisherId,
    publicationId: input.publication.publicationId,
    publicationHash: await recordHash2(input.publication),
    revision: input.revision,
    size: input.log.size,
    root: encodeBase64Url(input.log.tree.root),
    createdAt: input.createdAt,
    ...(deleted.length === 0 ? {} : { deleted: await deletedDigest(deleted) }),
  };
}
