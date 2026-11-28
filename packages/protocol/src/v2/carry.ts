/**
 * What a passkey value carries of one publication's entries (DESIGN.md sections 23 and 24): a newest
 * run of edition records checked against the publication's right edge, the records they name, and
 * the stubs of entries that expired or were deleted. Used by the publication value (format 5).
 */
import { decodeBase64Url, encodeBase64Url } from '../base64url';
import { fail } from '../errors';
import { canonicalize, type JsonValue } from '../json';
import type { AssetRecord, Digest, DocumentRecord, SourceRecord, Timestamp } from '../records';
import { parseContentRecord } from '../schema';
import type { CborValue } from './cbor';
import { packFrame, unpackFrame } from './frame';
import { ITEMS2 } from './limits';
import { parseEditionRecord2, parsePublicationRecord2 } from './schema';
import { leafHash, nodeHash, peaks as peakRanges } from './tree';
import { recordHash2, type EditionRecord2, type PublicationRecord2 } from './types';

export const toJson = (value: unknown) => JSON.parse(canonicalize(value as JsonValue)) as JsonValue;

/** A publication's right edge as a value carries it, with the editions it holds or carries. */
export type CarriedPublication = {
  /** The publication's position, for messages. */
  index?: number;
  publication: PublicationRecord2;
  size: number;
  /** Record hash of edition `size`; null when size is 0. */
  last: Digest | null;
  /** The peaks of `size`, left to right. */
  peaks: Digest[];
  editions?: PointerEditions;
};

/**
 * An edition whose entry the writing device pruned after it expired (MP2-156): only the edition
 * record's hash, 32 bytes in the value. It keeps the run's right edge rebuildable, so pruning entry 3
 * of 1 to 5 does not cut entries 1 and 2 out of the value. It is not an edition: it has no title, no
 * document and no expiresAt, and is never counted as one.
 */
export type ExpiredStub = { kind: 'expired' | 'deleted'; hash: Digest };

/** Any stub: an entry pruned after it expired, or one its author deleted. */
export const isExpiredStub = (record: EditionRecord2 | ExpiredStub): record is ExpiredStub => record.kind === 'expired' || record.kind === 'deleted';
/** A stub its author deleted (section 24, As built): a device that reads one drops the entry whatever its clock says. */
export const isDeletedStub = (record: EditionRecord2 | ExpiredStub): record is ExpiredStub => record.kind === 'deleted';

/**
 * A publication's newest editions, from edition `from + 1` to its head's size: their records, and
 * what proves them against the publication's right edge, the peaks of the first `from` leaves and
 * the record hash of edition `from` (the first carried edition's `previous`). An entry may be an
 * ExpiredStub. A run never starts with one: leading stubs are folded into `from` and `peaks`, so one
 * state has one encoding (the packer folds them, the reader refuses a value that does not).
 */
export type PointerEditions = {
  from: number;
  /** Record hash of edition `from`; null when `from` is 0. */
  previous: Digest | null;
  /** The peaks of the first `from` leaves, left to right. */
  peaks: Digest[];
  /** Editions `from + 1` to size, oldest first. */
  records: Array<EditionRecord2 | ExpiredStub>;
};

/** A run with no expired stub in it: what a reader that has no use for an expired entry works with. */
export type LiveEditions = Omit<PointerEditions, 'records'> & { records: EditionRecord2[] };

/**
 * The part of a run after its newest expired stub, for a reader that holds nothing of expired entries
 * (MP2-156): every record up to and including that stub folds into `from`, `previous` and `peaks`,
 * which stay exactly what a value carrying the shorter run would hold. The run itself when it has no
 * stub; undefined when its newest entry is a stub.
 */
export async function runAfterExpired(editions: PointerEditions): Promise<LiveEditions | undefined> {
  const last = editions.records.findLastIndex(isExpiredStub);
  if (last < 0) return editions as LiveEditions;
  if (last === editions.records.length - 1) return undefined;
  return (await cut(editions, editions.records.length - last - 1)) as LiveEditions;
}


/** What an edition names besides its own record: its document, source and images, and an older publication record. */
export type PointerContent = DocumentRecord | SourceRecord | AssetRecord | PublicationRecord2;

export const ms = (t: Timestamp) => Date.parse(t);
export const timestampOf = (n: number) => new Date(n).toISOString();
export const raw = (d: Digest) => decodeBase64Url(d);

// ---- The right edge after appending leaves ----

/** The peaks after appending `leaves` (raw record hashes) to a tree of `size` leaves known by its `edge`. */
export async function appendLeaves(size: number, edge: readonly Digest[], leaves: readonly Digest[]): Promise<Digest[]> {
  const stack = peakRanges(size).map((range, i) => ({ size: range.size, hash: raw(edge[i]!) as Uint8Array }));
  for (const leaf of leaves) {
    let carry = { size: 1, hash: (await leafHash(raw(leaf))) as Uint8Array };
    while (stack.length > 0 && stack.at(-1)!.size === carry.size) {
      const left = stack.pop()!;
      carry = { size: carry.size * 2, hash: await nodeHash(left.hash, carry.hash) };
    }
    stack.push(carry);
  }
  return stack.map((peak) => encodeBase64Url(peak.hash));
}

const hashOf = (record: EditionRecord2 | ExpiredStub) => (isExpiredStub(record) ? Promise.resolve(record.hash) : recordHash2(record));

/** The run without the stubs it starts with, which fold into `from` and the peaks like any dropped record; undefined when nothing is left. */
export async function withoutLeadingStubs(editions: PointerEditions): Promise<PointerEditions | undefined> {
  const stubs = editions.records.findIndex((r) => !isExpiredStub(r));
  if (stubs === 0) return editions;
  return stubs < 0 ? undefined : cut(editions, editions.records.length - stubs);
}

/** `editions` cut to its last `count` records: the cut's peaks are the old ones with the dropped records appended. */
export async function cut(editions: PointerEditions, count: number): Promise<PointerEditions> {
  const drop = editions.records.length - count;
  if (drop === 0) return editions;
  const dropped = editions.records.slice(0, drop);
  const hashes = await Promise.all(dropped.map(hashOf));
  return { from: editions.from + drop, previous: hashes.at(-1)!, peaks: await appendLeaves(editions.from, editions.peaks, hashes), records: editions.records.slice(drop) };
}

// ---- Encoding ----

export const MEDIA = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** An edition record by position: everything else is its publication's, its place's, or the edition before it. */
export const entryOf = (r: EditionRecord2 | ExpiredStub, current: Digest): CborValue =>
  isExpiredStub(r)
    ? // An expired stub is the bare hash; a deleted one is the hash in a one-item array.
      r.kind === 'deleted'
      ? [raw(r.hash)]
      : raw(r.hash)
    : [
        ms(r.createdAt),
        r.title,
        raw(r.documentHash),
        r.assetHashes.map(raw),
        r.sourceHash === null ? null : raw(r.sourceHash),
        r.publicationHash === current ? null : raw(r.publicationHash),
        // MP2-153: the seventh member, only when the record has an expiresAt.
        ...(r.expiresAt === undefined ? [] : [ms(r.expiresAt)]),
      ];

export async function contentOf(record: PointerContent): Promise<CborValue> {
  switch (record.kind) {
    case 'document':
      return [0, record.html];
    case 'source':
      return [1, record.text];
    case 'asset':
      // Section 25: a version 2 asset travels as its pack frame, as a publication does.
      if (record.v === 2) return [4, await packFrame(toJson(record))];
      return [2, MEDIA.indexOf(record.mediaType as (typeof MEDIA)[number]), record.width, record.height, record.byteLength, raw(record.data)];
    case 'publication':
      return [3, await packFrame(toJson(record))];
  }
}


/**
 * One entry a publication offers, in carrying order. A stub offers no text and no images. `time` orders
 * entries across publications: a record's createdAt, a stub's the createdAt of the nearest older
 * record of its publication, so it travels just before the record that needs it.
 */
export type Offer = { publication: number; record: EditionRecord2 | ExpiredStub; time: string; text: Digest[]; images: Digest[] };

/**
 * Every held edition of the kept publications, newest first across publications: each
 * publication's editions by sequence, descending, merged by createdAt (later first; a tie by the
 * publication's place in `kept`). So what is carried of each publication is always its newest run.
 */
export async function offersOf(kept: readonly CarriedPublication[]): Promise<Offer[]> {
  const queues = await Promise.all(
    kept.map(async (p, i) => {
      const current = await recordHash2(p.publication);
      let time = '';
      return [...(p.editions?.records ?? [])].map((record) => {
        if (isExpiredStub(record)) return { publication: i, record, time, text: [], images: [] };
        time = record.createdAt;
        return {
          publication: i,
          record,
          time,
          text: [record.documentHash, ...(record.sourceHash ? [record.sourceHash] : []), ...(record.publicationHash !== current ? [record.publicationHash] : [])],
          images: record.assetHashes,
        };
      }).reverse();
    }),
  );
  const out: Offer[] = [];
  for (;;) {
    let best = -1;
    for (let i = 0; i < queues.length; i++) if (queues[i]!.length > 0 && (best < 0 || queues[i]![0]!.time > queues[best]![0]!.time)) best = i;
    if (best < 0) break;
    out.push(queues[best]!.shift()!);
  }
  return out;
}

/**
 * The value at step `n` of the edition priority: the first `n` of records, then texts, then images,
 * each over `offers` in order. Records are cut per publication to the carried newest run.
 */
export async function withEditions<B extends { publications: P[]; content: PointerContent[] }, P extends CarriedPublication>(base: B, kept: readonly CarriedPublication[], offers: readonly Offer[], content: ReadonlyMap<Digest, PointerContent>, n: number): Promise<{ pointer: B; records: number; text: number; whole: number }> {
  const taken = Math.min(n, offers.length);
  const textOffers = offers.slice(0, Math.max(0, Math.min(n - offers.length, offers.length)));
  const imageOffers = offers.slice(0, Math.max(0, Math.min(n - 2 * offers.length, offers.length)));
  const perPublication = new Map<number, number>();
  for (const o of offers.slice(0, taken)) perPublication.set(o.publication, (perPublication.get(o.publication) ?? 0) + 1);
  const publications = await Promise.all(
    base.publications.map(async (p, i) => {
      const count = perPublication.get(i) ?? 0;
      const held = kept[i]!.editions;
      if (count === 0 || !held) return p;
      const run = await withoutLeadingStubs(await cut(held, count));
      return run ? { ...p, editions: run } : p;
    }),
  );
  const included: PointerContent[] = [];
  const seen = new Set<Digest>();
  const add = (hashes: readonly Digest[]) => {
    for (const h of hashes) {
      const record = content.get(h);
      if (record && !seen.has(h)) {
        seen.add(h);
        included.push(record);
      }
    }
  };
  // A text step counts only when its document is held; its source and older publication record come with it when held.
  const live = (o: Offer): o is Offer & { record: EditionRecord2 } => !isExpiredStub(o.record);
  const texts = textOffers.filter(live).filter((o) => content.has(o.record.documentHash));
  for (const o of texts) add(o.text);
  const images = imageOffers.filter(live).filter((o) => content.has(o.record.documentHash) && o.images.every((h) => content.has(h)));
  for (const o of images) add(o.images);
  // Whole: every record a link of it needs (its document, source, older publication record and images).
  const whole = texts.filter((o) => [...o.text, ...o.images].every((h) => seen.has(h))).length;
  // Stubs are positions in a run, not editions: they are in no count.
  return { pointer: { ...base, publications, content: included }, records: offers.slice(0, taken).filter(live).length, text: texts.length, whole };
}

export const malformed = (message: string): never => fail('INVALID_JSON', `passkey value: ${message}`);
export const isBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length;
export const nat = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
export const MAX_MS = 253402300799999;

/** A carried edition entry back to its record, at sequence `sequence` after `previous`. */
export function editionOf(entry: unknown, p: CarriedPublication, publisherId: Digest, current: Digest, sequence: number, previous: Digest | null): EditionRecord2 {
  if (!Array.isArray(entry) || (entry.length !== 6 && entry.length !== 7)) return malformed('expected [createdAt, title, documentHash, assetHashes, sourceHash, publicationHash] and optionally expiresAt');
  const [createdAt, title, documentHash, assetHashes, sourceHash, publicationHash, expiresAt] = entry;
  if (entry.length === 7 && !nat(expiresAt, MAX_MS)) return malformed('wrong edition types');
  if (!nat(createdAt, MAX_MS) || typeof title !== 'string' || !isBytes(documentHash, 32) || !Array.isArray(assetHashes) || assetHashes.some((h) => !isBytes(h, 32))) return malformed('wrong edition types');
  if (!(sourceHash === null || isBytes(sourceHash, 32)) || !(publicationHash === null || isBytes(publicationHash, 32))) return malformed('wrong edition types');
  if (publicationHash !== null && encodeBase64Url(publicationHash) === current) return malformed('the current publication record named in full');
  const record: EditionRecord2 = {
    v: 1,
    kind: 'edition',
    publisherId,
    publicationId: p.publication.publicationId,
    sequence,
    previous,
    title,
    createdAt: timestampOf(createdAt),
    publicationHash: publicationHash === null ? current : encodeBase64Url(publicationHash),
    documentHash: encodeBase64Url(documentHash),
    assetHashes: (assetHashes as Uint8Array[]).map(encodeBase64Url),
    sourceHash: sourceHash === null ? null : encodeBase64Url(sourceHash),
    ...(entry.length === 7 ? { expiresAt: timestampOf(expiresAt as number) } : {}),
  };
  return parseEditionRecord2(record, `/editions/${sequence}`);
}

/**
 * A publication's carried editions, checked: each record rebuilt, the first naming `previous`,
 * each later one the record before it, and every record appended to the peaks of `from` giving
 * exactly the publication's carried right edge and `last`. So no title, date or hash can change
 * without changing the head the pointer names. INVALID_HASH when they do not.
 */
export async function editionsOf(carried: unknown, p: CarriedPublication, publisherId: Digest): Promise<PointerEditions | undefined> {
  if (carried === null) return undefined;
  if (!Array.isArray(carried) || carried.length !== 4) return malformed('expected [from, previous, peaks, editions]');
  const [from, previous, fromPeaks, entries] = carried;
  if (!nat(from, p.size - 1) || !Array.isArray(fromPeaks) || !Array.isArray(entries) || entries.length !== p.size - from) return malformed('the carried editions do not end at the size');
  if ((from === 0) !== (previous === null) || (previous !== null && !isBytes(previous, 32))) return malformed('previous does not match from');
  const odd = from % 2 === 1;
  if (fromPeaks.length !== peakRanges(from).length - (odd ? 1 : 0) || fromPeaks.some((d) => !isBytes(d, 32))) return malformed('the peaks do not match from');
  const peaks = (fromPeaks as Uint8Array[]).map(encodeBase64Url);
  if (odd) peaks.push(encodeBase64Url(await leafHash(previous as Uint8Array)));
  const current = await recordHash2(p.publication);
  const records: Array<EditionRecord2 | ExpiredStub> = [];
  let before = previous === null ? null : encodeBase64Url(previous as Uint8Array);
  const hashes: Digest[] = [];
  for (const [i, entry] of entries.entries()) {
    if (entry instanceof Uint8Array) {
      // An expired stub: the edition record's hash. The right edge below checks it like any other leaf.
      if (entry.length !== 32) return malformed('an expired stub is not 32 bytes');
      if (i === 0) return malformed('a run starts with an expired stub: it belongs in from and the peaks');
      before = encodeBase64Url(entry);
      records.push({ kind: 'expired', hash: before });
      hashes.push(before);
      continue;
    }
    if (Array.isArray(entry) && entry.length === 1) {
      // A deleted stub (section 24, As built): like an expired one, checked by the right edge below.
      if (!isBytes(entry[0], 32)) return malformed('a deleted stub is not 32 bytes');
      if (i === 0) return malformed('a run starts with a stub: it belongs in from and the peaks');
      before = encodeBase64Url(entry[0]);
      records.push({ kind: 'deleted', hash: before });
      hashes.push(before);
      continue;
    }
    const record = editionOf(entry, p, publisherId, current, from + i + 1, before);
    records.push(record);
    before = await recordHash2(record);
    hashes.push(before);
  }
  const edge = await appendLeaves(from, peaks, hashes);
  if (before !== p.last || edge.length !== p.peaks.length || edge.some((d, i) => d !== p.peaks[i])) fail('INVALID_HASH', `passkey value: the entries carried for publication ${p.index ?? 0} are not the ones its head names`);
  return { from, previous: previous === null ? null : encodeBase64Url(previous as Uint8Array), peaks, records };
}

export async function contentFrom(entry: unknown, i: number): Promise<PointerContent> {
  if (!Array.isArray(entry) || entry.length < 2 || !nat(entry[0], 4)) return malformed('expected [kind, ...]');
  const path = `/content/${i}`;
  const [kind, ...rest] = entry;
  if (kind === 0 && rest.length === 1 && typeof rest[0] === 'string') return parseContentRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: rest[0] }, path, 'v2') as DocumentRecord;
  if (kind === 1 && rest.length === 1 && typeof rest[0] === 'string') return parseContentRecord({ v: 1, kind: 'source', mediaType: 'text/markdown', dialect: 'manifest-markdown/1', text: rest[0] }, path) as SourceRecord;
  if (kind === 2 && rest.length === 5 && nat(rest[0], MEDIA.length - 1) && nat(rest[1]) && nat(rest[2]) && nat(rest[3]) && rest[4] instanceof Uint8Array) {
    return parseContentRecord({ v: 1, kind: 'asset', mediaType: MEDIA[rest[0]]!, width: rest[1], height: rest[2], byteLength: rest[3], data: encodeBase64Url(rest[4]) }, path) as AssetRecord;
  }
  if (kind === 4 && rest.length === 1 && rest[0] instanceof Uint8Array) {
    const record = parseContentRecord(await unpackFrame(rest[0], { maxDepth: 64, maxItems: ITEMS2.record }), path);
    return record.kind === 'asset' && record.v === 2 ? record : malformed('expected a version 2 asset');
  }
  if (kind === 3 && rest.length === 1 && rest[0] instanceof Uint8Array) return parsePublicationRecord2(await unpackFrame(rest[0], { maxDepth: 64, maxItems: ITEMS2.record }), path);
  return malformed('wrong content types');
}
