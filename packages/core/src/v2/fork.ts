/**
 * Republishing a losing fork's editions (DESIGN.md MP2-126 rule 2). When two browsers both appended
 * to one publication from the same edition, the head with the higher revision, then the lower raw head hash, is kept, and the
 * browser whose head lost puts its own editions after the fork point on top of the kept head as new
 * editions: the next sequence, `previous` the kept tip, the same title, document, assets and
 * source, under the kept head's PublicationRecord2. Links already shared keep opening: their own
 * author heads still verify them.
 *
 * An entry keeps its own signed expiresAt (MP2-153). One whose time is not after the republishing
 * instant has expired and is not republished: a record may not expire before it is made.
 */
import { recordHash2, type EditionRecord2, type Head, type PublicationRecord2 } from '@manifest/protocol/v2';
import type { HashedRecord, ProtocolRecord } from '../ports/store';
import type { LogRow } from '../ports/log';
import { appendLeaf } from './state';

export type KeptTip = { head: Head; publication: PublicationRecord2; edge: string[]; newest: string | null };

export type Republished = {
  /** The new unsigned head over the kept tree and the republished editions. */
  head: Head;
  edge: string[];
  newest: string | null;
  /** One row per republished edition, in order. */
  rows: LogRow[];
  /** The new edition records; their documents, assets and sources are the ones already stored. */
  records: HashedRecord[];
  editions: EditionRecord2[];
  /** The sequence each republished edition had before, in the same order (an expired one is left out). */
  from: number[];
};

/**
 * The editions `losing` (ascending, one publication's) rebuilt on top of `kept`. Pure but for the
 * clock: each new edition and the new head take `now()`. With nothing to republish, the kept head
 * is returned as it is.
 */
export async function republishFork(deps: { now: () => string }, kept: KeptTip, losing: readonly EditionRecord2[]): Promise<Republished> {
  if (losing.length === 0) return { head: kept.head, edge: kept.edge, newest: kept.newest, rows: [], records: [], editions: [], from: [] };
  const publicationHash = await recordHash2(kept.publication);
  let size = kept.head.size;
  let edge = kept.edge;
  let previous = kept.newest;
  let root = kept.head.root;
  const rows: LogRow[] = [];
  const records: HashedRecord[] = [];
  const editions: EditionRecord2[] = [];
  const from: number[] = [];
  for (const old of losing) {
    if (old.publicationId !== kept.head.publicationId) throw new RangeError('an edition of another publication');
    const createdAt = deps.now();
    if (old.expiresAt !== undefined && !(Date.parse(old.expiresAt) > Date.parse(createdAt))) continue;
    const edition: EditionRecord2 = { ...old, sequence: size + 1, previous, publicationHash, createdAt };
    const hash = await recordHash2(edition);
    const appended = await appendLeaf(size, edge, hash);
    ({ size, edge, root } = appended);
    previous = hash;
    rows.push({ sequence: size, editionHash: hash, ...(edition.expiresAt === undefined ? {} : { expiresAt: edition.expiresAt }) });
    records.push({ hash, record: edition as unknown as ProtocolRecord });
    editions.push(edition);
    from.push(old.sequence);
  }
  if (editions.length === 0) return { head: kept.head, edge: kept.edge, newest: kept.newest, rows: [], records: [], editions: [], from: [] };
  const head: Head = { ...kept.head, publicationHash, revision: kept.head.revision + 1, size, root, createdAt: editions.at(-1)!.createdAt };
  return { head, edge, newest: previous, rows, records, editions, from };
}
