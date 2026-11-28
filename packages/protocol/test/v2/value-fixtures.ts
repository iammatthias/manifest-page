// SOFTWARE-KEY FIXTURES for the value body of format 8 (DESIGN 27.3, 32.19): the vectors' publisher (scalar 1) as the one
// identity key, any number of publications under it, and head proofs by the vectors' deterministic signer.
// Protocol behavior only, never a passkey ceremony. Built from the vectors' records alone.
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { nextAuthority } from '../../src/authority';
import { keyIdOf, publicationIdOf, type AssetRecord, type AuthorityCertificate, type DocumentRecord, type KeyDescriptor, type PublisherRecord } from '../../src/records';
import { headOf } from '../../src/v2/build';
import { offersOf, withEditions, type CarriedPublication, type PointerContent } from '../../src/v2/carry';
import { fullTree, peaks } from '../../src/v2/tree';
import { closeCommitment, epochZeroHash, headCommitment, headHash, recordHash2, type EditionRecord2, type Head, type PublicationRecord2, type WebAuthnProof2 } from '../../src/v2/types';
import { encodeValueBody, valueHead, type Value, type ValueClose, type ValuePublication, type ValueState } from '../../src/v2/value';
import { modelSigner } from './model';
import { loadVectors } from './vectors';

type VectorLink = { records: Array<{ kind: string }>; authorityChain: AuthorityCertificate[] };

export type Held = { entry: Omit<ValuePublication, 'proof' | 'base' | 'vouchers'>; content: Map<string, PointerContent>; editions: EditionRecord2[]; head: Head };

export async function makeAuthor() {
  const { fixtureKey, prove } = await modelSigner();
  const link = loadVectors<{ vectors: Array<{ link: VectorLink }> }>('link.json').vectors[0]!.link;
  const publisher = link.records.find((r) => r.kind === 'publisher') as unknown as PublisherRecord;
  const base = link.records.find((r) => r.kind === 'publication') as unknown as PublicationRecord2;
  /** Epoch 0 with no approval (DESIGN 24.12). Its one active key is the founding key, scalar 1. */
  const authorityChain: AuthorityCertificate[] = link.authorityChain;
  const identity = await fixtureKey(1n);
  const keyId = publisher.foundingKey.keyId;

  /** Publication `n`: its own seed, so its own publicationId. */
  async function publication(n: number, extra: Partial<PublicationRecord2> = {}): Promise<PublicationRecord2> {
    const seed = encodeBase64Url(new Uint8Array(32).fill(n));
    return { ...base, seed, publicationId: await publicationIdOf(publisher.publisherId, seed), title: `Publication ${n}`, ...extra };
  }

  /**
   * `count` entries of `record`, every one held whole: entry s has body `html(s)` and images `images(s)`.
   * Entry times are `start` plus s hours, so publications given different starts interleave.
   */
  async function held(
    record: PublicationRecord2,
    count: number,
    options: { html?: (s: number) => string; images?: (s: number) => AssetRecord[]; expires?: (s: number) => string | undefined; start?: number; revision?: number } = {},
  ): Promise<Held> {
    const html = options.html ?? ((s: number) => `<p>Entry ${s} of ${record.title}. The harbour lights came on one by one.</p>`);
    const start = options.start ?? Date.UTC(2026, 0, 1);
    const publicationHash = await recordHash2(record);
    const content = new Map<string, PointerContent>();
    const editions: EditionRecord2[] = [];
    for (let s = 1; s <= count; s++) {
      const images = options.images?.(s) ?? [];
      const hashed = await Promise.all(images.map(async (image) => ({ image, hash: await recordHash2(image) })));
      hashed.sort((a, b) => Buffer.compare(decodeBase64Url(a.hash), decodeBase64Url(b.hash)));
      const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: `${html(s)}${hashed.map((h) => `<img data-asset="${h.hash}" alt="">`).join('')}` };
      const documentHash = await recordHash2(document);
      content.set(documentHash, document);
      for (const h of hashed) content.set(h.hash, h.image);
      const expiresAt = options.expires?.(s);
      editions.push({
        v: 1,
        kind: 'edition',
        publisherId: publisher.publisherId,
        publicationId: record.publicationId,
        sequence: s,
        previous: s === 1 ? null : await recordHash2(editions.at(-1)!),
        title: `Entry ${s}`,
        createdAt: new Date(start + s * 3_600_000).toISOString(),
        publicationHash,
        documentHash,
        assetHashes: hashed.map((h) => h.hash),
        sourceHash: null,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      });
    }
    const hashes = await Promise.all(editions.map((e) => recordHash2(e)));
    const tree = await fullTree(hashes.map(decodeBase64Url));
    const edge = await Promise.all(peaks(count).map(async (range) => encodeBase64Url(await tree.subtree(range))));
    const entry: Omit<ValuePublication, 'proof' | 'base' | 'vouchers'> = {
      revision: options.revision ?? (count || 1),
      createdAt: '2026-11-21T12:00:00.000Z',
      publication: {
        publication: record,
        size: count,
        last: hashes.at(-1) ?? null,
        peaks: edge,
        ...(count > 0 ? { editions: { from: 0, previous: null, peaks: [], records: editions } } : {}),
      },
      deleted: [],
    };
    // The head over the whole tree, so a test can check that the value's right edge rebuilds it.
    const head = await headOf({ publication: record, revision: entry.revision, log: { size: count, tree }, createdAt: entry.createdAt, deleted: [] });
    return { entry, content, editions, head };
  }

  const epochZero = await epochZeroHash(authorityChain);
  /** A `publication-head` proof over `head` under epoch 0 by the founding key (DESIGN 31). */
  const signHead = async (head: Head): Promise<WebAuthnProof2> => {
    const hash = await headHash(head);
    return prove(identity, keyId, 'publication-head', await headCommitment(epochZero, head), `value head ${hash}`);
  };

  /** A `publication-close` proof over the identity of `publicationId` (MP2-212) by the founding key. Labelled by the id, so it takes no label a head proof would have had. */
  const signClose = async (publicationId: string): Promise<ValueClose> => ({ publicationId, proof: await prove(identity, keyId, 'publication-close', await closeCommitment(authorityChain, publicationId), `value close ${publicationId}`) });

  /** The publications in publicationId order, every record they hold, each head signed unless `signed` is false. */
  /** The next epoch after `chain` with `keys` active, approved by `approvers`: a history whose approvals verify under the fixture profile. */
  async function epoch(chain: AuthorityCertificate[], keys: KeyDescriptor[], approvers: Array<[unknown, 'authority' | 'key-accept']>, createdAt = '2026-11-24T10:00:00.000Z'): Promise<AuthorityCertificate[]> {
    const { body, authorityHash } = await nextAuthority(chain.at(-1)!.body, keys, createdAt);
    const approvals = [];
    for (const [key, purpose] of approvers) approvals.push(await prove(key, await keyIdOf((key as { publicKey: KeyDescriptor['publicKey'] }).publicKey), purpose, authorityHash, `value epoch ${purpose} ${createdAt}`));
    approvals.sort((a: { purpose: string }, b: { purpose: string }) => (a.purpose === b.purpose ? 0 : a.purpose === 'authority' ? -1 : 1));
    return [...chain, { body, approvals } as AuthorityCertificate];
  }

  async function state(helds: readonly Held[], options: { signed?: boolean; closed?: string[] } = {}): Promise<ValueState> {
    const sorted = [...helds].sort((a, b) => Buffer.compare(decodeBase64Url(a.entry.publication.publication.publicationId), decodeBase64Url(b.entry.publication.publication.publicationId)));
    const content = new Map<string, PointerContent>();
    for (const h of sorted) for (const [hash, record] of h.content) content.set(hash, record);
    const publications = await Promise.all(sorted.map(async (h) => ({ ...h.entry, proof: options.signed === false ? null : await signHead(await valueHead(h.entry)), base: null, vouchers: null })));
    return { publisher, authorityChain, publications, closed: await Promise.all((options.closed ?? []).map(signClose)), content };
  }

  return { publisher, authorityChain, epochZero, identity, keyId, prove, fixtureKey, publication, held, signHead, signClose, state, epoch };
}

/**
 * The cut format 5 made, as a reference for packValue's: the largest step of the priority whose
 * encoding fits, found by bisecting over whole encodings (`encodeValueBody` of each candidate, the stream, which is what a capacity bounds).
 */
export async function bisectValue(state: ValueState, capacity: number) {
  const kept = state.publications.map((p) => p.publication);
  const base = { publications: kept.map(({ editions: _, ...bare }) => bare as CarriedPublication), content: [] as PointerContent[] };
  const offers = await offersOf(kept);
  const at = async (n: number) => {
    const step = await withEditions(base, kept, offers, state.content, n);
    const value: Value = { ...state, publications: state.publications.map((p, i) => ({ ...p, publication: step.pointer.publications[i]! })), content: step.pointer.content };
    try {
      const bytes = await encodeValueBody(value);
      return bytes.length <= capacity ? { bytes, records: step.records, text: step.text, whole: step.whole } : null;
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  };
  let [low, high] = [0, offers.length * 3];
  let best = (await at(0))!;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const step = await at(mid);
    if (step) [low, best] = [mid, step];
    else high = mid - 1;
  }
  return best;
}

/** An image of `bytes` random bytes: it does not compress. */
export const noise = (bytes: number, seed: number): AssetRecord => {
  const data = new Uint8Array(bytes);
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < bytes; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    data[i] = x & 0xff;
  }
  return { v: 1, kind: 'asset', mediaType: 'image/png', width: 64, height: 64, byteLength: bytes, data: encodeBase64Url(data) };
};
