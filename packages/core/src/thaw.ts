/**
 * Rebuilds a stored preparation for publish and preparation.read. Every derived value comes from
 * the frozen records, and each is checked against the stored identities: the preparation ID
 * against its binding, record hashes against their records, and a fresh Merkle build against the
 * bound snapshot hash. A commit built from the result therefore matches what was prepared.
 */
import type { LocalPublisher, Preparation, StudioStorePort } from './ports/store';
import {
  parseSnapshot,
  prepareSnapshot,
  recordHash,
  snapshotHash,
  type ContentRecord,
  type EditionRecord,
} from '@manifest/protocol';
import { authorityChain } from './author-state';
import { parseStoredRecord } from './records';
import { fail } from './envelope';
import { preparationIdOf, signingKey, type Frozen } from './freeze';

const damaged = (what: string): never =>
  fail('STALE_PREPARATION', `the stored preparation is damaged: ${what}`, { diagnosticCode: 'preparation-damaged' });

export async function thaw(store: StudioStorePort, publisher: LocalPublisher, stored: Preparation): Promise<Frozen> {
  const { binding } = stored;
  if ((await preparationIdOf(binding)) !== stored.preparationId) damaged('preparation id');
  const snapshot = parseSnapshot(stored.snapshot);
  if ((await snapshotHash(snapshot)) !== binding.snapshotHash) damaged('snapshot hash');

  const records = new Map<string, ContentRecord>();
  for (const entry of stored.records) {
    const record = parseStoredRecord(entry.record);
    if ((await recordHash(record)) !== entry.hash) damaged('record hash');
    records.set(entry.hash, record);
  }
  const publisherRecord = records.get(snapshot.publisherHash);
  const manifest = records.get(snapshot.manifestHash);
  if (publisherRecord?.kind !== 'publisher' || manifest?.kind !== 'manifest') return damaged('publisher or manifest');

  const chain = await authorityChain(store, snapshot.authorityHash);
  const prepared = await prepareSnapshot({
    publisher: publisherRecord,
    authorityChain: chain,
    manifest,
    records: [...records.values()],
    sequence: snapshot.sequence,
    previous: snapshot.previous,
    createdAt: snapshot.createdAt,
  });
  if (prepared.snapshotHash !== binding.snapshotHash) damaged('Merkle tree');

  // The new edition heads the listing of the one publication whose settings are bound.
  const ownId = binding.settingsRevisions[0]?.publicationId;
  const head = manifest.publications.find((p) => p.publicationId === ownId)?.head ?? null;
  const edition = head === null ? undefined : records.get(head);
  if (edition?.kind !== 'edition') return damaged('new edition');

  return {
    preparationId: stored.preparationId,
    binding,
    prepared,
    edition: { hash: head!, record: edition as EditionRecord },
    signingKey: signingKey(chain, publisher),
  };
}
