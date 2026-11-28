import { canonicalize, recordHash, snapshotHash, type JsonValue } from '@manifest/protocol';
import { recordHash2 } from '@manifest/protocol/v2';
import type { Tx } from './database';
import type { HashedRecord, HashedSnapshot, StoredAuthority } from './local-data';
import { conflict, invalid, type Failure } from './outcome';
import type { Shape } from './shape';

/**
 * Stores an object addressed by its full hash once. A second write with the same hash and
 * the same hashed content is a no-op; the same hash over different content is a conflict
 * (MP-CAT-005). `hashed` selects the part the hash covers, so a certificate or snapshot that
 * arrives again with different approvals keeps the first copy.
 */
export async function putImmutable<T extends { hash: string }>(
  tx: Tx,
  store: string,
  key: IDBValidKey,
  shape: Shape<T>,
  value: T,
  hashed: (value: T) => unknown,
): Promise<Failure | null> {
  const existing = await tx.get(store, key, shape);
  if (existing === undefined) {
    await tx.put(store, value, key);
    return null;
  }
  const same = canonicalize(hashed(existing) as JsonValue) === canonicalize(hashed(value) as JsonValue);
  return same ? null : conflict({ code: 'INVALID_PROOF', reason: 'record-mismatch', target: { object: 'record', hash: value.hash } });
}

/**
 * Recomputes every claimed hash against its content (MP-ARC-008, MP-ARC-010), so a record
 * cannot be stored under a hash it does not have. Call it before the transaction opens: hashing
 * awaits crypto.subtle, and a transaction body may await only IndexedDB requests.
 */
export async function verifyHashes(claimed: {
  records?: readonly HashedRecord[];
  authorities?: readonly StoredAuthority[];
  snapshot?: HashedSnapshot;
}): Promise<Failure | null> {
  // The stored shapes check a record's kind, not its fields; the hash covers whatever JSON is there.
  for (const { hash, record } of claimed.records ?? []) {
    const computed = (record as { v: number }).v === 2 ? await recordHash2(record as never) : await recordHash(record as never);
    if (computed !== hash) return invalid(`record ${hash} does not have that hash`);
  }
  for (const { hash, certificate } of claimed.authorities ?? []) {
    if ((await recordHash(certificate.body)) !== hash) return invalid(`authority ${hash} does not have that hash`);
  }
  const { snapshot } = claimed;
  if (snapshot && (await snapshotHash(snapshot.stored.snapshot as never)) !== snapshot.hash) {
    return invalid(`snapshot ${snapshot.hash} does not have that hash`);
  }
  return null;
}
