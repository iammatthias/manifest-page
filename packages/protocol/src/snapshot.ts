/**
 * Snapshot building (PROTOCOL.md sections 5 and 6). prepareSnapshot gathers the share selection
 * into sorted leaves, proofs and an unsigned Snapshot. The caller obtains a snapshot-purpose
 * WebAuthn proof over `snapshotHash`, then assembleBundle adds it. Inspect the assembled bundle
 * with the verifier profile before committing or sharing it.
 */
import { compareDigests } from './authority';
import { decodeBase64Url, encodeBase64Url } from './base64url';
import { tooLarge } from './codec';
import { fail } from './errors';
import { canonicalize } from './json';
import { LIMITS } from './limits';
import { buildMerkleTree, inclusionProof } from './merkle';
import {
  recordHash,
  snapshotHash,
  type AuthorityCertificate,
  type Bundle,
  type ContentRecord,
  type Digest,
  type ManifestRecord,
  type PublisherRecord,
  type RecordEntry,
  type Snapshot,
  type Timestamp,
  type WebAuthnProof,
} from './records';

export type SnapshotSelection = {
  publisher: PublisherRecord;
  /** The contiguous chain from epoch zero to the authority the signer belongs to. */
  authorityChain: AuthorityCertificate[];
  manifest: ManifestRecord;
  /** Every other record in the share selection. Duplicates are merged by hash. */
  records: readonly ContentRecord[];
  sequence: number;
  previous: Digest | null;
  createdAt: Timestamp;
};

export type PreparedSnapshot = {
  snapshot: Snapshot;
  /** The commitmentHash the snapshot-purpose proof must sign. */
  snapshotHash: Digest;
  authorityChain: AuthorityCertificate[];
  records: RecordEntry[];
};

export async function prepareSnapshot(selection: SnapshotSelection): Promise<PreparedSnapshot> {
  const current = selection.authorityChain.at(-1);
  if (current === undefined) fail('INVALID_AUTHORITY', 'a snapshot needs an authority chain');
  const unique = new Map<Digest, ContentRecord>();
  for (const record of [selection.publisher, selection.manifest, ...selection.records]) unique.set(await recordHash(record), record);
  if (unique.size > LIMITS.transportedRecords) fail('SIZE_LIMIT', 'a bundle carries at most 512 records');

  const sorted = [...unique].sort(([a], [b]) => compareDigests(a, b));
  const tree = await buildMerkleTree(sorted.map(([hash]) => decodeBase64Url(hash)));
  const records = sorted.map(([hash, record], index) => ({
    hash,
    record,
    proof: { index, siblings: inclusionProof(tree, index).map(encodeBase64Url) },
  }));
  const snapshot: Snapshot = {
    v: 1,
    kind: 'snapshot',
    publisherId: selection.publisher.publisherId,
    publisherHash: await recordHash(selection.publisher),
    authorityHash: await recordHash(current.body),
    manifestHash: await recordHash(selection.manifest),
    treeRoot: encodeBase64Url(tree.root),
    leafCount: records.length,
    sequence: selection.sequence,
    previous: selection.previous,
    createdAt: selection.createdAt,
  };
  // Everything but the authorization is known, so its size is a lower bound on the final bundle's.
  const unsigned = canonicalize({ v: 1, kind: 'bundle', snapshot, authorityChain: selection.authorityChain, records } as never);
  if (new TextEncoder().encode(unsigned).length > LIMITS.bundleDecodedBytes) throw tooLarge('the share selection exceeds the 1 MiB bundle');
  return { snapshot, snapshotHash: await snapshotHash(snapshot), authorityChain: selection.authorityChain, records };
}

export const assembleBundle = (prepared: PreparedSnapshot, authorization: WebAuthnProof): Bundle => ({
  v: 1,
  kind: 'bundle',
  snapshot: prepared.snapshot,
  authorization,
  authorityChain: prepared.authorityChain,
  records: prepared.records,
});
