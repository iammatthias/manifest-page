/**
 * The identity passkey's value, format 8 (DESIGN.md 27.3, 32.19): every publication of one publisher
 * in one stream, DEFLATE(dictionary 1, CBOR [frame, publications, closed, content]), behind an
 * envelope that a key derived from the passkey's PRF output authenticates (value-key.ts). A closed
 * publication is its id and the `publication-close` proof over its identity (MP2-196, MP2-212): no
 * close is unsigned.
 *
 *   packValue(state, capacity)  ─▶ PackedValue (the stream)      openValue(bytes, context)  ─▶ VouchedValue
 *
 * There is one reader, `openValue`, and it reads nothing without a key: no function here decodes a
 * bare stream. A head proof inside a value is a real signature, and checking it is the caller's, as
 * it is for every signature here: the reader rebuilds each proof whole (its commitment is
 * `headCommitment` of epoch 0 of `authorityChain` and `valueHead(publication)`, or of the base head
 * it rebuilds; its key the one its index names in the last epoch of `authorityChain`) and checks only
 * its shape. Everything else is checked here: each carried entry against its publication's right
 * edge, each carried record against the hash an entry names, the order of the lists, `vouchers`, and
 * that the CBOR is the one the packer writes.
 */
import { compareDigests, verifyAuthorityChain } from '../authority';
import { decodeBase64Url, encodeBase64Url } from '../base64url';
import { fail } from '../errors';
import type { JsonValue } from '../json';
import { publicationIdOf, type AuthorityCertificate, type Digest, type KeyDescriptor, type PublisherRecord, type Timestamp } from '../records';
import { array, parseContentRecord } from '../schema';
import { headOf } from './build';
import {
  appendLeaves,
  contentFrom,
  contentOf,
  editionsOf,
  entryOf,
  isBytes,
  isDeletedStub,
  isExpiredStub,
  malformed,
  MAX_MS,
  ms,
  nat,
  offersOf,
  raw,
  timestampOf,
  toJson,
  withEditions,
  type CarriedPublication,
  type Offer,
  type PointerContent,
  type PointerEditions,
} from './carry';
import { cborItems, decodeCbor, encodeCbor, type CborValue } from './cbor';
import { deflateRaw } from './deflate';
import { DICTIONARY_1 } from './dictionary';
import { FRAME_TAGS, packFrame, unpackFrame } from './frame';
import { ITEMS2 } from './limits';
import { ENVELOPE_BYTES, readEnvelope, relateHistories, type EnvelopeRefusal, type HistoryRelation, type ValueKey } from './value-key';
import type { VerifierProfile } from '../webauthn';
import { historyKeys, parseCertificate2 } from './link';
import { inflateWithDictionary } from './pack';
import { parsePublicationRecord2, parseWebAuthnProof2 } from './schema';
import { leafHash, peaks as peakRanges, rootFrom } from './tree';
import { deletedDigest, epochZeroHash, headCommitment, publicationIdentity, recordHash2, REVISION_MAX, type Head, type WebAuthnProof2 } from './types';

type Bytes = Uint8Array<ArrayBuffer>;

export const VALUE_FORMAT = 8;
/** The most a value may be, envelope and stream (MP2-193 rule 1). */
export const VALUE_BYTES_MAX = 524_288;
/** The most a value's CBOR body may inflate to: the file bound (MP2-101). */
export const VALUE_DECODED_BYTES = 8_388_608;

/** One open publication as the value holds it. */
export type ValuePublication = {
  /** The current head's revision and time; with `publication` they rebuild the head exactly (`valueHead`). */
  revision: number;
  createdAt: Timestamp;
  /** The publication record, right edge, and (packing: held, unpacked: carried) entries. */
  publication: CarriedPublication;
  /** The `publication-head` proof over this head, or null when the writer holds none. */
  proof: WebAuthnProof2 | null;
  /**
   * DESIGN 29.3 item 3: an earlier head of this publication and its proof, for a head with no proof.
   * Unpacked: rebuilt from the carried run, unverified, and null whenever `proof` is set. Packing: written
   * only when there is no `proof` and the run carried reaches back to the base's size.
   */
  base: ValueBase | null;
  /**
   * Every entry the writer holds as deleted, in sequence order, each once (24.12 item 6). The run's own
   * deleted stubs are its tail, in run order; the order of those below the run is the writer's to keep.
   * The head names their digest (MP2-201), so this is the list the head names.
   */
  deleted: Digest[];
  /**
   * DESIGN 32.4, MP2-222. Null beside a head proof: the head is proven. A strictly
   * ascending list of indices into the last epoch's active keys, beside a base or no proof: the head
   * is vouched, and the list names every passkey whose session stood behind it on its way here (the
   * reader adds the passkey it read). Null beside a base or no proof: the head is unsigned.
   */
  vouchers: number[] | null;
};

/** An earlier head of a publication and its `publication-head` proof (DESIGN 29.3 item 3). */
export type ValueBase = { head: Head; proof: WebAuthnProof2 };

/** A publication the author deleted: its id and the `publication-close` proof over its `publicationIdentity` (MP2-196, MP2-212). */
export type ValueClose = { publicationId: Digest; proof: WebAuthnProof2 };

export type Value = {
  publisher: PublisherRecord;
  authorityChain: AuthorityCertificate[];
  /** Strictly ascending publicationId. */
  publications: ValuePublication[];
  /** The publications the author deleted, strictly ascending by publicationId, none of them in `publications`. */
  closed: ValueClose[];
  /** Records the carried entries name, each once across every publication, in packing order. */
  content: PointerContent[];
};

/** What packValue takes: the value with every held entry, and the records this device holds by hash. */
export type ValueState = Omit<Value, 'content'> & { content: ReadonlyMap<Digest, PointerContent> };

export type PackedValue = {
  bytes: Bytes;
  /** Entries carried, across every publication: as a record (title and date), with their text, and whole. `held` counts what the state held. */
  editions: { records: number; text: number; whole: number; held: number };
  /** Head proofs written. A proof whose key is not active in the last epoch is left out (27.11). */
  proofs: number;
  /** Bases written in place of a head proof (DESIGN 29.3 item 3). */
  bases: number;
};

/** The head a value's publication stands for, its deleted list's digest included (MP2-201): a present proof commits to its hash. */
export async function valueHead(entry: Pick<ValuePublication, 'publication' | 'revision' | 'createdAt' | 'deleted'>): Promise<Head> {
  const { publication: p } = entry;
  const ranges = peakRanges(p.size);
  if (ranges.length !== p.peaks.length) throw new RangeError('the right edge has the wrong number of peaks');
  const root = (await rootFrom(p.size, ranges.map((range, i) => [range, raw(p.peaks[i]!)] as const)))!;
  return headOf({ publication: p.publication, revision: entry.revision, log: { size: p.size, tree: { size: p.size, root, subtree: () => Promise.reject(new RangeError('a value holds only the right edge')) } }, createdAt: entry.createdAt, deleted: entry.deleted });
}

/** The root of the first `size` leaves of the tree a run continues: the run's peaks at `from` and its leaf hashes up to `size`. */
async function rootAt(run: PointerEditions, size: number): Promise<Digest> {
  const hashes = await Promise.all(run.records.slice(0, size - run.from).map((r) => (isExpiredStub(r) ? r.hash : recordHash2(r))));
  const peaks = await appendLeaves(run.from, run.peaks, hashes);
  return encodeBase64Url((await rootFrom(size, peakRanges(size).map((range, i) => [range, raw(peaks[i]!)] as const)))!);
}

/** Whether a base of `size` is written beside `run`: its root is the head's at the head's size, else the run reaches back to it (29.3 item 3). */
const reaches = (size: number, run: PointerEditions | undefined, headSize: number) => size === headSize || (run !== undefined && run.from <= size);

/** The keys a head proof may name: the active keys of the last epoch. */
const activeKeys = (chain: readonly AuthorityCertificate[]): readonly KeyDescriptor[] => chain.at(-1)?.body.activeKeys ?? [];

// ---- Encoding ----

/**
 * A value's parts that do not depend on how many entries are carried. The proof slot does, through
 * the base: `slotOf` picks it for each run.
 */
type Fixed = {
  frame: Bytes;
  publications: Array<{ fields: CborValue; record: Bytes; edge: CborValue; proof: CborValue; base: { size: number; item: CborValue } | null; size: number; deleted: Bytes[]; current: Digest; vouchers: CborValue }>;
  closed: CborValue[];
};

/** The proof slot beside `run`: the head proof, else the base when the run reaches back to it, else null. */
const slotOf = (p: Fixed['publications'][number], run: PointerEditions | undefined): CborValue => (p.proof !== null ? p.proof : p.base && reaches(p.base.size, run, p.size) ? p.base.item : null);

/** Why `deleted` does not fit the run: a repeat, the run's deleted stubs not its tail in run order, or a listed hash the run carries as live or expired. */
async function deletedMisfit(deleted: readonly Digest[], editions: PointerEditions | undefined): Promise<string | null> {
  if (new Set(deleted).size !== deleted.length) return 'the deleted list repeats an entry';
  const records = editions?.records ?? [];
  const stubs = records.filter(isDeletedStub).map((r) => r.hash);
  const tail = deleted.slice(deleted.length - stubs.length);
  if (deleted.length < stubs.length || tail.some((h, i) => h !== stubs[i])) return 'the deleted list does not end with the run’s deleted entries, in order';
  const listed = new Set(deleted);
  for (const r of records) {
    if (r.kind === 'deleted') continue;
    if (listed.has(isExpiredStub(r) ? r.hash : await recordHash2(r))) return 'the deleted list names an entry the run carries';
  }
  return null;
}

/** The right edge as format 5 writes it: when the size is odd the last peak is H(0x00 || last) and is not carried. */
async function edgeOf(p: CarriedPublication): Promise<CborValue> {
  if (p.peaks.length !== peakRanges(p.size).length || (p.size === 0) !== (p.last === null)) throw new RangeError('the right edge is inconsistent with the size');
  const derivable = p.size % 2 === 1 && p.last !== null && encodeBase64Url(await leafHash(raw(p.last))) === p.peaks.at(-1);
  return [p.last === null ? null : raw(p.last), derivable, (derivable ? p.peaks.slice(0, -1) : p.peaks).map(raw)];
}

/**
 * A head proof without what the value determines: its profile, purpose and commitment, and its key
 * (keyId and credentialId) as an index into the last epoch's active keys. Null for one by a key no
 * longer active (27.11: such a head counts as one without its proof). RangeError for a proof that
 * could never verify here: another purpose, head or epoch 0, or a credential id that is not its key's.
 */
async function proofOf(proof: WebAuthnProof2, head: Head, epochZero: Digest, keys: readonly KeyDescriptor[]): Promise<CborValue> {
  if (proof.profile !== 'webauthn-es256-v1' || proof.purpose !== 'publication-head') throw new RangeError('a head proof has another profile or purpose');
  if (proof.commitmentHash !== (await headCommitment(epochZero, head))) throw new RangeError(`the proof of publication ${head.publicationId} is not over its head and epoch 0`);
  const index = keys.findIndex((k) => k.keyId === proof.keyId);
  if (index < 0) return null;
  if (keys[index]!.credentialId !== proof.credentialId) throw new RangeError('a head proof names another credential than its key’s');
  return [index, raw(proof.nonce), decodeBase64Url(proof.clientDataJSON), decodeBase64Url(proof.authenticatorData), decodeBase64Url(proof.signature)];
}

/**
 * The base as `[[revision, size, createdAtMs], publicationHash, deleted, proof]` (29.3 item 3), with
 * the size the run must reach back to; null when the entry has a proof or no base, or the base's key is
 * no longer active. `publicationHash` is null for the carried record; `deleted` null for no deleted
 * entry, true for the carried list, else its digest. RangeError for a base that is not an earlier
 * head of this tree: another publication, a revision not below the head's, a size above it, a root
 * that the carried run gives otherwise, a digest of no deleted entry, or a proof that could never verify.
 */
async function baseOf(entry: ValuePublication, head: Head, epochZero: Digest, keys: readonly KeyDescriptor[], current: Digest): Promise<{ size: number; item: CborValue } | null> {
  if (entry.proof !== null || !entry.base) return null;
  const { head: base, proof } = entry.base;
  if (base.v !== 2 || base.kind !== 'head' || base.publisherId !== head.publisherId || base.publicationId !== head.publicationId) throw new RangeError('a base of another publication');
  if (!Number.isSafeInteger(base.revision) || base.revision < 1 || base.revision >= head.revision) throw new RangeError('a base is not older than its head');
  if (!Number.isSafeInteger(base.size) || base.size < 0 || base.size > head.size) throw new RangeError('a base is larger than its head');
  const run = entry.publication.editions;
  if (base.size === head.size ? base.root !== head.root : run && run.from <= base.size && (await rootAt(run, base.size)) !== base.root) throw new RangeError('a base that is not a prefix of the carried tree');
  const listed = await deletedDigest(entry.deleted);
  if (base.deleted === listed && entry.deleted.length === 0) throw new RangeError('a base names the digest of no deleted entry');
  const item = await proofOf(proof, base, epochZero, keys);
  if (item === null) return null;
  const deleted = base.deleted === undefined ? null : base.deleted === listed ? true : raw(base.deleted);
  return { size: base.size, item: [[base.revision, base.size, ms(base.createdAt)], base.publicationHash === current ? null : raw(base.publicationHash), deleted, item] };
}

/**
 * A close as `[publicationId, [keyIndex, nonce, clientDataJSON, authenticatorData, signature]]`: the
 * key as an index into `historyKeys`, since a close by a key retired since still counts. RangeError
 * for one that could never verify: another purpose, a commitment that is not the publication's
 * identity under this publisher and epoch 0 (MP2-212), a key the history never named, or a
 * credential id that is not its key's.
 */
async function closeOf({ publicationId, proof }: ValueClose, keys: readonly KeyDescriptor[], epochZero: Digest, publisherId: Digest): Promise<CborValue> {
  if (proof.profile !== 'webauthn-es256-v1' || proof.purpose !== 'publication-close') throw new RangeError('a close proof has another profile or purpose');
  if (proof.commitmentHash !== (await publicationIdentity(epochZero, publisherId, publicationId))) throw new RangeError(`the close proof of publication ${publicationId} is over another publication`);
  const index = keys.findIndex((k) => k.keyId === proof.keyId);
  if (index < 0) throw new RangeError('a close proof names a key the key history never held');
  if (keys[index]!.credentialId !== proof.credentialId) throw new RangeError('a close proof names another credential than its key’s');
  return [raw(publicationId), [index, raw(proof.nonce), decodeBase64Url(proof.clientDataJSON), decodeBase64Url(proof.authenticatorData), decodeBase64Url(proof.signature)]];
}

/** The `vouchers` member as the packer writes it (MP2-222). RangeError for a list beside a head proof, an empty list, an index outside the keys, or one out of order. */
function vouchersOf(vouchers: readonly number[] | null | undefined, proven: boolean, keys: number): CborValue {
  if (vouchers === null || vouchers === undefined) return null;
  if (proven) throw new RangeError('a head is proven or vouched, never both');
  if (vouchers.length === 0) throw new RangeError('a vouched head names at least one key');
  for (const [i, index] of vouchers.entries()) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= keys) throw new RangeError('a voucher is not an active key of the last epoch');
    if (i > 0 && vouchers[i - 1]! >= index) throw new RangeError('the vouchers are not strictly ascending');
  }
  return [...vouchers];
}

async function fixedOf(value: Omit<Value, 'content'>): Promise<Fixed> {
  const keys = activeKeys(value.authorityChain);
  const ever = historyKeys(value.authorityChain);
  const epochZero = await epochZeroHash(value.authorityChain);
  return {
    frame: await packFrame({ records: [toJson(value.publisher)], authorityChain: toJson(value.authorityChain) }),
    publications: await Promise.all(
      value.publications.map(async (entry) => {
        if (!Number.isSafeInteger(entry.revision) || entry.revision < 1 || entry.revision > REVISION_MAX) throw new RangeError(`a head's revision is 1 to ${REVISION_MAX}`);
        const head = await valueHead(entry);
        const current = await recordHash2(entry.publication.publication);
        return {
          fields: [entry.revision, entry.publication.size, ms(entry.createdAt)],
          record: await packFrame(toJson(entry.publication.publication)),
          edge: await edgeOf(entry.publication),
          proof: entry.proof === null ? null : await proofOf(entry.proof, head, epochZero, keys),
          base: await baseOf(entry, head, epochZero, keys, current),
          size: entry.publication.size,
          deleted: entry.deleted.map(raw),
          current,
          vouchers: vouchersOf(entry.vouchers, entry.proof !== null, keys.length),
        };
      }),
    ),
    closed: await Promise.all(value.closed.map((close) => closeOf(close, ever, epochZero, value.publisher.publisherId))),
  };
}

function runOf(e: PointerEditions | undefined, current: Digest): CborValue {
  if (!e || e.records.length === 0) return null;
  if (isExpiredStub(e.records[0]!)) throw new RangeError('a run starts with a stub: fold it into from and the peaks');
  const fromPeaks = e.from % 2 === 1 ? e.peaks.slice(0, -1) : e.peaks;
  return [e.from, e.previous === null ? null : raw(e.previous), fromPeaks.map(raw), e.records.map((r) => entryOf(r, current))];
}

/** The CBOR body: `[frame, publications, closed, content]`, each publication ending with its `vouchers`. */
function bodyOf(fixed: Fixed, runs: ReadonlyArray<PointerEditions | undefined>, content: readonly CborValue[]): Bytes {
  const publications = fixed.publications.map((p, i): CborValue => [p.fields, p.record, p.edge, slotOf(p, runs[i]), runOf(runs[i], p.current), p.deleted, p.vouchers]);
  return encodeCbor([fixed.frame, publications, fixed.closed, [...content]]);
}

/** The stream: the body under DEFLATE with dictionary 1. */
const deflated = (cbor: Uint8Array): Bytes => deflateRaw(cbor, DICTIONARY_1) as Bytes;

// ---- Packing ----

/** RangeError unless `ids` is strictly ascending. */
function ascending(ids: readonly Digest[], what: string) {
  for (let i = 1; i < ids.length; i++) if (compareDigests(ids[i - 1]!, ids[i]!) >= 0) throw new RangeError(`${what} is not in strictly ascending publicationId order`);
}

/** RangeError for what the reader would refuse in the lists: their order, a closed id that is open, a run that does not end at its size, a deleted list that does not fit its run. */
async function checkLists(value: Omit<Value, 'content'>) {
  ascending(value.publications.map((p) => p.publication.publication.publicationId), 'the publication list');
  ascending(value.closed.map((c) => c.publicationId), 'the closed list');
  const open = new Set(value.publications.map((p) => p.publication.publication.publicationId));
  if (value.closed.some((c) => open.has(c.publicationId))) throw new RangeError('a closed publication is in the publication list');
  for (const p of value.publications) {
    const run = p.publication.editions;
    if (run && run.from + run.records.length !== p.publication.size) throw new RangeError('the entries do not end at the size');
    const misfit = await deletedMisfit(p.deleted, run);
    if (misfit) throw new RangeError(misfit);
  }
}

/**
 * The stream of exactly `value`, with no fit: its runs and content as given. What the tag covers
 * behind the envelope (DESIGN 32.19). RangeError for what packValue refuses, for a publication with
 * both a proof and a base or whose run does not reach back to its base, for `vouchers` the reader
 * would refuse (MP2-222), and when the stream is over VALUE_BYTES_MAX, VALUE_DECODED_BYTES inflated
 * or ITEMS2.value items. For a caller that has chosen what to carry, and for checking packValue's cut.
 */
export async function encodeValueBody(value: Value): Promise<Bytes> {
  await checkLists(value);
  const fixed = await fixedOf(value);
  for (const [i, p] of value.publications.entries()) {
    if (p.proof !== null && p.base) throw new RangeError('a publication carries both a head proof and a base');
    const base = fixed.publications[i]!.base;
    if (base && !reaches(base.size, p.publication.editions, p.publication.size)) throw new RangeError('the carried entries do not reach back to the base');
  }
  const cbor = bodyOf(fixed, value.publications.map((p) => p.publication.editions), await Promise.all(value.content.map(contentOf)));
  if (cbor.length > VALUE_DECODED_BYTES) throw new RangeError(`the value inflates to ${cbor.length} bytes, over ${VALUE_DECODED_BYTES}`);
  if (cborItems(cbor) > ITEMS2.value) throw new RangeError(`the value is over ${ITEMS2.value} CBOR items`);
  const bytes = deflated(cbor);
  if (bytes.length > VALUE_BYTES_MAX) throw new RangeError(`the value is ${bytes.length} bytes, over ${VALUE_BYTES_MAX}`);
  return bytes;
}

/**
 * What one step of the priority adds. `raw`: its CBOR bytes. `fixed`: the packed bytes estimated
 * without the ratio, byte strings (hashes, image data) at their length, since DEFLATE cannot shrink
 * them, and an entry's other members (date, title, structure) at FIELDS_RATIO. `text`: the other
 * bytes of the records it carries (documents, sources), packed at the ratio the fit measures.
 */
type Weight = { raw: number; fixed: number; text: number };

/** What an entry's date, title and structure pack to against their CBOR length (measured on the fixtures, about 0.5). */
const FIELDS_RATIO = 0.5;

function weightOf(value: CborValue, kind: 'entry' | 'content'): Weight {
  let bytes = 0;
  const walk = (v: CborValue) => {
    if (v instanceof Uint8Array) bytes += v.length;
    else if (Array.isArray(v)) v.forEach(walk);
  };
  walk(value);
  const raw = encodeCbor(value).length;
  return kind === 'entry' ? { raw, fixed: bytes + FIELDS_RATIO * (raw - bytes), text: 0 } : { raw, fixed: bytes, text: raw - bytes };
}

/** A measured step: n, its CBOR length, its packed bytes when it was deflated (its CBOR was within the decoded bound), and the bases it writes. */
type Measured = { n: number; decoded: number; bytes: Bytes | null; counts: { records: number; text: number; whole: number }; bases: number };

/** Whole encodings the fit may make after the fixed part: the bisect it replaces made about eleven (27.8). */
const FIT_ENCODES = 4;
/** The fit stops once less than this share of a bound's room after the fixed part is left: about 5 KB at the cap, eight 250-word entries of the 650 that fit. */
const FIT_SLACK = 1 / 100;
/** A value of at most this many CBOR bytes is cheap to encode, so when the estimate leaves it unsettled the fit bisects it. */
const CHEAP_BYTES = 262_144;

/**
 * The value's stream within min(`capacity`, VALUE_BYTES_MAX less the envelope) bytes (the caller
 * takes the envelope's bytes off a passkey's `capacity`), inflating to at most VALUE_DECODED_BYTES
 * and ITEMS2.value CBOR items:
 * the fixed part always (frame, each publication's head fields, record, right edge, proof and the
 * whole deleted list, and `closed` with its proofs), then MP2-141's priority across every publication
 * by time: entry records newest first, then their texts, then their images. A publication with no
 * proof carries its base once the run reaches back to it (29.3 item 3).
 *
 * The cut is chosen from estimates, not by bisecting (27.8): each step's CBOR bytes are weighed
 * (`Weight`), the largest step the estimate admits is encoded, and each encoding corrects the
 * estimate, scaled through the two measured points nearest the bound and with the text ratio refitted.
 * At most FIT_ENCODES whole encodings follow the fixed part's, the fit stops once less than FIT_SLACK
 * of the bound is left, and only a measured encoding that fits is returned.
 *
 * RangeError when the fixed part alone does not fit, a list is out of order, `closed` names an open
 * publication, a held run does not end at its size, `deleted` does not fit its run, a revision is over
 * REVISION_MAX, a base is not an earlier head of the tree, or a proof could never verify for its head
 * or its close (another purpose, head, epoch 0, publication or credential). A proof over a head that
 * names other deleted entries than `deleted` is one over another head.
 */
export async function packValue(state: ValueState, capacity: number): Promise<PackedValue> {
  // The envelope's bytes come off the cap, so a sealed value is never over VALUE_BYTES_MAX whatever capacity is asked.
  const limit = Math.min(capacity, VALUE_BYTES_MAX - ENVELOPE_BYTES);
  await checkLists(state);
  const fixed = await fixedOf(state);
  const kept = state.publications.map((p) => p.publication);
  const base = { publications: kept.map(({ editions: _, ...bare }) => bare as CarriedPublication), content: [] as PointerContent[] };
  const offers = await offersOf(kept);
  const contentCbor = new Map<PointerContent, CborValue>();
  for (const record of state.content.values()) contentCbor.set(record, await contentOf(record));

  const measure = async (n: number): Promise<Measured> => {
    const step = await withEditions(base, kept, offers, state.content, n);
    const runs = step.pointer.publications.map((p) => p.editions);
    const cbor = bodyOf(fixed, runs, step.pointer.content.map((c) => contentCbor.get(c)!));
    const bytes = cbor.length <= VALUE_DECODED_BYTES && cborItems(cbor) <= ITEMS2.value ? deflated(cbor) : null;
    const bases = fixed.publications.filter((p, i) => p.proof === null && p.base !== null && slotOf(p, runs[i]) !== null).length;
    return { n, decoded: cbor.length, bytes, counts: { records: step.records, text: step.text, whole: step.whole }, bases };
  };
  const fits = (m: Measured) => m.bytes !== null && m.bytes.length <= limit;
  const packed = (m: Measured): PackedValue => ({ bytes: m.bytes!, editions: { ...m.counts, held: offers.filter((o) => !isExpiredStub(o.record)).length }, proofs: fixed.publications.filter((p) => p.proof !== null).length, bases: m.bases });

  const none = await measure(0);
  if (!fits(none)) throw new RangeError(`not even the value's fixed part fits in ${limit} bytes`);
  const total = offers.length * 3;
  if (total === 0) return packed(none);

  const sums = cumulative(stepWeights(offers, kept, fixed, state.content, contentCbor));
  /** Estimated packed bytes of step n beyond the fixed part, at ratio r for compressible bytes. */
  const estimate = (n: number, r: number) => sums[n]!.fixed + r * sums[n]!.text;
  const decodedOf = (n: number) => sums[n]!.raw;

  let lo = none;
  let hi: Measured | null = null;
  // Prose compresses about 3 times against its compiled HTML (DESIGN 23.6); measurements refit it.
  let ratio = 0.35;
  // Aim a quarter of the slack under each bound, so a guess that is close lands on the side that fits.
  const target = limit * (1 - FIT_SLACK / 4);
  const decodedTarget = VALUE_DECODED_BYTES * (1 - FIT_SLACK / 4);
  /** The largest n in (lo, end) whose estimate, anchored at `lo`, is within both targets: a scan, since a run's peaks make the sums non-monotone. */
  const next = (): number | null => {
    const end = hi ? hi.n : total + 1;
    const anchor = lo.bytes!.length;
    // The estimate scaled through two measured points: `lo` and `hi` when both are known, else the fixed part and `lo`.
    const [a, b] = hi?.bytes ? [lo, hi] : [none, lo];
    const span = estimate(b.n, ratio) - estimate(a.n, ratio);
    const scale = b !== a && span > 0 ? Math.min(4, Math.max(0.25, (b.bytes!.length - a.bytes!.length) / span)) : 1;
    const admits = (n: number) => anchor + scale * (estimate(n, ratio) - estimate(lo.n, ratio)) <= target && lo.decoded + decodedOf(n) - decodedOf(lo.n) <= decodedTarget;
    for (let n = end - 1; n > lo.n; n--) if (admits(n)) return n;
    // Nothing is estimated to fit: the step after `lo` decides, unless what it adds without text (mostly byte strings) is over the room left.
    const step = lo.n + 1;
    return step < end && sums[step]!.fixed - sums[lo.n]!.fixed <= limit - anchor ? step : null;
  };
  const settled = () => lo.n === total || (hi !== null && hi.n - lo.n <= 1) || (limit - lo.bytes!.length) / (limit - none.bytes!.length) < FIT_SLACK || (VALUE_DECODED_BYTES - lo.decoded) / VALUE_DECODED_BYTES < FIT_SLACK;
  for (let encodes = 0; encodes < FIT_ENCODES; encodes++) {
    const n = next();
    if (n === null) break;
    const m = await measure(n);
    // Refit the ratio on the stretch from `lo` when text dominates it: records alone are mostly hashes, and fit it badly.
    const d = plus(sums[n]!, sums[lo.n]!, -1);
    if (m.bytes !== null && d.text > 4 * d.fixed) ratio = Math.min(1.2, Math.max(0.01, (m.bytes.length - lo.bytes!.length - d.fixed) / d.text));
    if (fits(m)) lo = m;
    else hi = m;
    if (settled()) break;
  }
  // Where the estimate went wrong (shared records, repetitive text, a run's peaks), small values are bisected: their encodings are cheap.
  while (!settled()) {
    const mid = Math.ceil((lo.n + (hi ? hi.n : total + 1)) / 2);
    if (lo.decoded + decodedOf(mid) - decodedOf(lo.n) > CHEAP_BYTES) break;
    const m = await measure(mid);
    if (fits(m)) lo = m;
    else hi = m;
  }
  return packed(lo);
}

const plus = (a: Weight, b: Weight, sign = 1): Weight => ({ raw: a.raw + sign * b.raw, fixed: a.fixed + sign * b.fixed, text: a.text + sign * b.text });
const NOTHING: Weight = { raw: 0, fixed: 0, text: 0 };
/** CBOR head bytes of an unsigned integer or a length. */
const head = (n: number) => (n < 24 ? 1 : n < 256 ? 2 : n < 65_536 ? 3 : 5);

/**
 * The weight of a held run cut to its last `c` records, for c = 0 to its length, as runOf writes it:
 * leading stubs folded, `previous` and the peaks of `from` (32 bytes each, the last one left out when
 * `from` is odd), then the entries. The peaks are why carrying one more record can cost less.
 */
function runWeights(held: PointerEditions | undefined, size: number, current: Digest): Weight[] {
  const records = held?.records ?? [];
  // after[i]: the weight of entries i to the last.
  const after: Weight[] = [NOTHING];
  for (const r of [...records].reverse()) after.unshift(plus(after[0]!, weightOf(entryOf(r, current), 'entry')));
  const edge = peakRanges(size);
  const out: Weight[] = [NOTHING];
  for (let c = 1; c <= records.length; c++) {
    let first = records.length - c;
    while (first < records.length && isExpiredStub(records[first]!)) first++;
    const count = records.length - first;
    if (count === 0) {
      out.push(NOTHING);
      continue;
    }
    const from = size - count;
    // The peaks of `from` that are also peaks of `size` repeat the right edge, which DEFLATE matches.
    const ranges = peakRanges(from).slice(0, from % 2 === 1 ? -1 : undefined);
    const shared = ranges.filter((r, i) => edge[i] !== undefined && edge[i]!.start === r.start && edge[i]!.size === r.size).length;
    const hashes = (from > 0 ? 32 : 0) + 32 * (ranges.length - shared);
    const structure = 1 + head(from) + (from > 0 ? 2 : 1) + head(ranges.length) + 2 * ranges.length + head(count);
    out.push(plus({ raw: hashes + structure + 32 * shared, fixed: hashes + FIELDS_RATIO * structure + 4 * shared, text: 0 }, after[first]!));
  }
  return out;
}

/** Each step's weight, in withEditions's order: records newest first, then texts, then images, each record once. */
function stepWeights(offers: readonly Offer[], kept: readonly CarriedPublication[], fixed: Fixed, content: ReadonlyMap<Digest, PointerContent>, cbor: ReadonlyMap<PointerContent, CborValue>): Weight[] {
  const runs = kept.map((p, i) => runWeights(p.editions, p.size, fixed.publications[i]!.current));
  const taken = kept.map(() => 0);
  const weights: Weight[] = offers.map((o) => {
    const c = ++taken[o.publication]!;
    const run = runs[o.publication]!;
    return plus(run[c]!, run[c - 1]!, -1);
  });
  const seen = new Set<Digest>();
  const add = (hashes: readonly Digest[]) => {
    let w = NOTHING;
    for (const h of hashes) {
      const record = content.get(h);
      if (!record || seen.has(h)) continue;
      seen.add(h);
      w = plus(w, weightOf(cbor.get(record)!, 'content'));
    }
    return w;
  };
  const live = (o: Offer): o is Offer & { record: { documentHash: Digest } } => !isExpiredStub(o.record);
  for (const o of offers) weights.push(live(o) && content.has(o.record.documentHash) ? add(o.text) : NOTHING);
  for (const o of offers) weights.push(live(o) && content.has(o.record.documentHash) && o.images.every((h) => content.has(h)) ? add(o.images) : NOTHING);
  return weights;
}

/** Prefix sums: entry n is the weight of the first n steps. */
function cumulative(weights: readonly Weight[]): Weight[] {
  const out: Weight[] = [NOTHING];
  for (const w of weights) out.push(plus(out.at(-1)!, w));
  return out;
}

// ---- Reading ----

/** A head proof back from its index form, whole, committing to `head` and `epochZero`. Its signature is the caller's to check. */
async function proofFrom(item: CborValue, keys: readonly KeyDescriptor[], epochZero: Digest, head: Head, path: string): Promise<WebAuthnProof2> {
  if (!Array.isArray(item) || item.length !== 5) return malformed('expected [keyIndex, nonce, clientDataJSON, authenticatorData, signature]');
  const [index, nonce, clientData, authenticatorData, signature] = item;
  if (!nat(index, keys.length - 1) || keys.length === 0) return malformed('a head proof names no active key of the last epoch');
  if (!isBytes(nonce, 32) || !(clientData instanceof Uint8Array) || !(authenticatorData instanceof Uint8Array) || !(signature instanceof Uint8Array)) return malformed('wrong head proof types');
  const key = keys[index]!;
  const proof: WebAuthnProof2 = {
    profile: 'webauthn-es256-v1',
    purpose: 'publication-head',
    commitmentHash: await headCommitment(epochZero, head),
    keyId: key.keyId,
    nonce: encodeBase64Url(nonce),
    credentialId: key.credentialId,
    clientDataJSON: encodeBase64Url(clientData),
    authenticatorData: encodeBase64Url(authenticatorData),
    signature: encodeBase64Url(signature),
  };
  return parseWebAuthnProof2(proof, path);
}

/** A close back from its index form, whole, committing to the publication's identity under `epochZero` (MP2-212). Its signature is the caller's to check. */
async function closeFrom(item: CborValue, keys: readonly KeyDescriptor[], i: number, epochZero: Digest, publisherId: Digest): Promise<ValueClose> {
  if (!Array.isArray(item) || item.length !== 2 || !isBytes(item[0], 32) || !Array.isArray(item[1]) || item[1].length !== 5) return malformed('expected [publicationId, [keyIndex, nonce, clientDataJSON, authenticatorData, signature]]');
  const [index, nonce, clientData, authenticatorData, signature] = item[1];
  if (!nat(index, keys.length - 1) || keys.length === 0) return malformed('a close proof names no key of the key history');
  if (!isBytes(nonce, 32) || !(clientData instanceof Uint8Array) || !(authenticatorData instanceof Uint8Array) || !(signature instanceof Uint8Array)) return malformed('wrong close proof types');
  const key = keys[index]!;
  const publicationId = encodeBase64Url(item[0]);
  const proof: WebAuthnProof2 = {
    profile: 'webauthn-es256-v1',
    purpose: 'publication-close',
    commitmentHash: await publicationIdentity(epochZero, publisherId, publicationId),
    keyId: key.keyId,
    nonce: encodeBase64Url(nonce),
    credentialId: key.credentialId,
    clientDataJSON: encodeBase64Url(clientData),
    authenticatorData: encodeBase64Url(authenticatorData),
    signature: encodeBase64Url(signature),
  };
  return { publicationId, proof: parseWebAuthnProof2(proof, `/closed/${i}/proof`) };
}

async function frameOf(frame: Uint8Array): Promise<{ publisher: PublisherRecord; authorityChain: AuthorityCertificate[] }> {
  const block = (await unpackFrame(frame, { maxDepth: 64, maxItems: ITEMS2.link })) as Record<string, JsonValue>;
  const records = Array.isArray(block?.['records']) && block['records'].length === 1 ? block['records'] : malformed('the frame holds one record, the publisher');
  const publisher = parseContentRecord(records[0], '/records/0');
  if (publisher.kind !== 'publisher') fail('SCHEMA_INVALID', 'the first record is not the publisher', '/records/0');
  return { publisher, authorityChain: array(block['authorityChain'], '/authorityChain', 1, 33, parseCertificate2) };
}

/**
 * A base back from `[[revision, size, createdAtMs], publicationHash, deleted, proof]` beside `head`,
 * its root rebuilt from the carried run (29.3 item 3). Refused: a revision not below the head's, a
 * size above the head's or below the run's `from` (or other than the head's with no run), and each
 * form the packer would not write: the carried record or deleted list named in full, or true for no
 * deleted entry.
 */
async function baseFrom(item: unknown[], entry: Omit<ValuePublication, 'proof' | 'base' | 'vouchers'>, head: Head, keys: readonly KeyDescriptor[], epochZero: Digest, current: Digest, path: string): Promise<ValueBase> {
  const [fields, publicationHash, deleted, proofItem] = item;
  if (!Array.isArray(fields) || fields.length !== 3 || !nat(fields[0], REVISION_MAX) || fields[0] < 1 || !nat(fields[1], 65_536) || !nat(fields[2], MAX_MS)) return malformed('wrong base fields');
  const [revision, size, createdAt] = fields as [number, number, number];
  if (revision >= head.revision) malformed('a base is not older than its head');
  if (size > head.size) malformed('a base is larger than its head');
  const run = entry.publication.editions;
  if (run ? size < run.from : size !== head.size) malformed('the carried entries do not reach back to the base');
  if (!(publicationHash === null || isBytes(publicationHash, 32)) || !(deleted === null || deleted === true || isBytes(deleted, 32))) return malformed('wrong base types');
  if (publicationHash !== null && encodeBase64Url(publicationHash) === current) malformed('a base names the carried publication record in full');
  const listed = await deletedDigest(entry.deleted);
  if (deleted === true && entry.deleted.length === 0) malformed('a base names a deleted list the publication does not carry');
  if (deleted instanceof Uint8Array && encodeBase64Url(deleted) === listed) malformed('a base names the carried deleted list in full');
  const base: Head = {
    v: 2,
    kind: 'head',
    publisherId: head.publisherId,
    publicationId: head.publicationId,
    publicationHash: publicationHash === null ? current : encodeBase64Url(publicationHash),
    revision,
    size,
    root: size === head.size ? head.root : await rootAt(run!, size),
    createdAt: timestampOf(createdAt),
    ...(deleted === null ? {} : { deleted: deleted === true ? listed : encodeBase64Url(deleted as Uint8Array) }),
  };
  return { head: base, proof: await proofFrom(proofItem as CborValue, keys, epochZero, base, `${path}/proof`) };
}

/** `vouchers` back from the body (MP2-222): null, or a strictly ascending list of one or more indices into the last epoch's active keys, never beside a head proof. */
function vouchersFrom(item: unknown, proven: boolean, keys: number): number[] | null {
  if (item === null) return null;
  if (!Array.isArray(item) || item.length === 0 || item.some((index, i) => !nat(index, keys - 1) || (i > 0 && (item[i - 1] as number) >= index))) return malformed('vouchers are null or strictly ascending indices of active keys');
  if (proven) return malformed('a head is proven or vouched, never both');
  return item as number[];
}

async function publicationFrom(row: unknown, i: number, publisher: PublisherRecord, keys: readonly KeyDescriptor[], epochZero: Digest): Promise<ValuePublication> {
  if (!Array.isArray(row) || row.length !== 7) return malformed('expected [head, record, edge, proof, editions, deleted, vouchers]');
  const [fields, recordFrame, edge, proofItem, carried, deletedList] = row;
  if (!Array.isArray(fields) || fields.length !== 3 || !nat(fields[0], REVISION_MAX) || fields[0] < 1 || !nat(fields[1], 65_536) || !nat(fields[2], MAX_MS)) return malformed('wrong head fields');
  if (!(recordFrame instanceof Uint8Array) || !Array.isArray(edge) || edge.length !== 3) return malformed('wrong member types');
  if (!Array.isArray(deletedList) || deletedList.some((h) => !isBytes(h, 32))) return malformed('the deleted list is not 32-byte hashes');
  const path = `/publications/${i}`;
  const record = parsePublicationRecord2(await unpackFrame(recordFrame, { maxDepth: 64, maxItems: ITEMS2.record }), `${path}/record`);
  if (record.publisherId !== publisher.publisherId) fail('SCHEMA_INVALID', 'a publication record of another publisher', `${path}/record`);
  if ((await publicationIdOf(publisher.publisherId, record.seed)) !== record.publicationId) fail('SCHEMA_INVALID', 'a publication id that is not its seed’s', `${path}/record`);
  const size = fields[1];
  const [last, derivable, carriedPeaks] = edge;
  if ((size === 0) !== (last === null) || (last !== null && !isBytes(last, 32)) || typeof derivable !== 'boolean' || !Array.isArray(carriedPeaks)) return malformed('last does not match the size');
  if (derivable !== (size % 2 === 1) || carriedPeaks.length !== peakRanges(size).length - (derivable ? 1 : 0) || carriedPeaks.some((d) => !isBytes(d, 32))) return malformed('the right edge does not match the size');
  const peaks = (carriedPeaks as Uint8Array[]).map(encodeBase64Url);
  if (derivable) peaks.push(encodeBase64Url(await leafHash(last as Uint8Array)));
  const bare: CarriedPublication = { index: i, publication: record, size, last: last === null ? null : encodeBase64Url(last as Uint8Array), peaks };
  const editions = await editionsOf(carried, bare, publisher.publisherId);
  const { index: _, ...publication } = editions ? { ...bare, editions } : bare;
  const deleted = (deletedList as Uint8Array[]).map(encodeBase64Url);
  const misfit = await deletedMisfit(deleted, publication.editions);
  if (misfit) malformed(misfit);
  const entry = { revision: fields[0], createdAt: timestampOf(fields[2]), publication, deleted };
  const head = await valueHead(entry);
  // The proof slot: null, the proof of this head, or a base (29.3 item 3).
  const proven = proofItem !== null && !(Array.isArray(proofItem) && proofItem.length === 4);
  const standing = { vouchers: vouchersFrom(row[6], proven, keys.length) };
  if (proofItem === null) return { ...entry, proof: null, base: null, ...standing };
  if (!proven) return { ...entry, proof: null, base: await baseFrom(proofItem as unknown[], entry, head, keys, epochZero, await recordHash2(record), `${path}/base`), ...standing };
  return { ...entry, proof: await proofFrom(proofItem as CborValue, keys, epochZero, head, `${path}/proof`), base: null, ...standing };
}

type Top = { body: Uint8Array; frame: Uint8Array; rows: CborValue[]; closedList: CborValue[]; contentList: CborValue[] };
type Frame = { publisher: PublisherRecord; authorityChain: AuthorityCertificate[] };

/** The body's four members, with only their types checked. */
function topOf(body: Uint8Array): Top {
  const top = decodeCbor(body, { maxDepth: 10, maxItems: ITEMS2.value, tags: FRAME_TAGS });
  if (!Array.isArray(top) || top.length !== 4 || !(top[0] instanceof Uint8Array) || !Array.isArray(top[1]) || !Array.isArray(top[2]) || !Array.isArray(top[3])) return malformed('expected [frame, publications, closed, content]');
  return { body, frame: top[0], rows: top[1], closedList: top[2], contentList: top[3] };
}

/** The body read strictly under its frame, and held to the canonical encoding of what it holds. */
/**
 * Strictly: the frame's publisher and key history, each publication (its record of this publisher
 * with the id its seed gives, its right edge against its size, every carried entry against that
 * edge, its deleted list against its run, a revision of at most REVISION_MAX, a proof's key index
 * within the last epoch's active keys, a base older than the head and reached by the run, its
 * `vouchers`), strictly ascending publication ids, `closed` strictly ascending and disjoint from them,
 * and every content record named by a carried entry, each once. It verifies no signature.
 */
async function valueFrom({ body, rows, closedList, contentList }: Top, { publisher, authorityChain }: Frame): Promise<Value> {
  const keys = activeKeys(authorityChain);
  const epochZero = await epochZeroHash(authorityChain);
  const publications: ValuePublication[] = [];
  for (const [i, row] of rows.entries()) publications.push(await publicationFrom(row, i, publisher, keys, epochZero));
  const ids = publications.map((p) => p.publication.publication.publicationId);
  for (let i = 1; i < ids.length; i++) if (compareDigests(ids[i - 1]!, ids[i]!) >= 0) malformed('the publications are not in strictly ascending publicationId order');
  const ever = historyKeys(authorityChain);
  const closed: ValueClose[] = [];
  for (const [i, item] of closedList.entries()) closed.push(await closeFrom(item, ever, i, epochZero, publisher.publisherId));
  for (let i = 1; i < closed.length; i++) if (compareDigests(closed[i - 1]!.publicationId, closed[i]!.publicationId) >= 0) malformed('the closed publications are not strictly ascending');
  const open = new Set(ids);
  if (closed.some((c) => open.has(c.publicationId))) malformed('a closed publication is listed as open');
  const named = new Set<Digest>();
  for (const p of publications) {
    for (const r of p.publication.editions?.records ?? []) if (!isExpiredStub(r)) for (const h of [r.documentHash, r.publicationHash, ...r.assetHashes, ...(r.sourceHash ? [r.sourceHash] : [])]) named.add(h);
  }
  const content: PointerContent[] = [];
  const seen = new Set<Digest>();
  for (const [i, item] of contentList.entries()) {
    const record = await contentFrom(item, i);
    const h = await recordHash2(record);
    if (!named.has(h) || seen.has(h)) malformed('a carried record no entry names, or one carried twice');
    seen.add(h);
    content.push(record);
  }
  const value: Value = { publisher, authorityChain, publications, closed, content };
  const again = bodyOf(await fixedOf(value), publications.map((p) => p.publication.editions), await Promise.all(content.map(contentOf)));
  if (again.length !== body.length || again.some((b, i) => b !== body[i])) malformed('not the canonical encoding of the value it holds');
  return value;
}

// ---- Format 8: the one reader of a value (DESIGN 32.19 part 1, 32.20) ----

/** A value whose tag verified under the key of the passkey that was read. Only `openValue` makes one, so only a vouched value reaches a merge. */
export type VouchedValue = Value & { readonly authorizedBy: Digest };

/** Why a value is refused, in the order the checks run. */
export type ValueRefusal = EnvelopeRefusal | 'body-malformed' | 'another-publisher' | 'key-history' | 'passkey-retired';

/** The publisher and key history a reader holds. */
export type Held = { publisher: PublisherRecord; authorityChain: AuthorityCertificate[] };

/** Two key histories that diverged, each verified from epoch 0: for the choice of 29.5. Nothing is stored from them. */
export type DivergedHistories = { held: AuthorityCertificate[]; theirs: AuthorityCertificate[] };

/**
 * `key`: the reader's handle on the key this read derived. `readBy`: given the keys active in the
 * last epoch of the longer key history, the key id of the passkey that was read, or null when it is
 * not among them. A host that knows which passkey it read answers from that; a sign-in that holds no
 * publisher verifies its own assertion against the keys given.
 */
export type OpenContext = { profile: VerifierProfile; held: Held | null; key: ValueKey; readBy: (active: readonly KeyDescriptor[]) => Promise<Digest | null> | Digest | null };
export type Refused = { ok: false; refusal: ValueRefusal; histories?: DivergedHistories };
export type OpenedValue = { ok: true; value: VouchedValue; authorizedBy: Digest; previous: Uint8Array; history: Exclude<HistoryRelation, 'diverged'> };

/**
 * The one reader of a value. In order: at most VALUE_BYTES_MAX bytes and first byte 8
 * (`value-format`); longer than the envelope (`envelope-malformed`); the value's key check is the
 * reader's (`value-key`); the tag verifies over the key check, `previous` and the stream
 * (`value-mac`); the stream inflates and its frame parses (`body-malformed`); the publisher is the one
 * held (`another-publisher`); the value's key history is the one held, older, or longer by epochs that
 * verify, and a reader that holds none takes the value's own, verified from epoch 0 (`key-history`
 * when the two diverged, with both); the passkey that was read is active in the last epoch of the
 * longer history (`passkey-retired`); the body parses strictly and is canonical (`body-malformed`).
 *
 * It concludes that these bytes were written by a party that could evaluate this passkey's PRF, or
 * that holds what such an evaluation returned. It does not conclude that the value is the newest, or
 * that the passkey signed any head in it. Nothing of a refused value is returned but two diverged
 * key histories.
 */
export async function openValue(bytes: Uint8Array, { profile, held, key, readBy }: OpenContext): Promise<OpenedValue | Refused> {
  if (bytes.length > VALUE_BYTES_MAX) return { ok: false, refusal: 'value-format' };
  const read = await readEnvelope(bytes, key);
  if (!read.ok) return read;
  const { envelope } = read;
  let top: Top;
  let frame: Frame;
  try {
    top = topOf(inflateWithDictionary(envelope.stream, VALUE_DECODED_BYTES));
    frame = await frameOf(top.frame);
  } catch {
    return { ok: false, refusal: 'body-malformed' };
  }
  if (held && frame.publisher.publisherId !== held.publisher.publisherId) return { ok: false, refusal: 'another-publisher' };
  const history = held ? await relateHistories(held.authorityChain, frame.authorityChain) : 'longer';
  // A history this reader does not already hold whole is verified from epoch 0 before anything is made of it.
  if (history === 'longer' || history === 'diverged') {
    try {
      await verifyAuthorityChain(frame.publisher, frame.authorityChain, profile, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });
    } catch {
      return { ok: false, refusal: 'body-malformed' };
    }
  }
  if (history === 'diverged') return { ok: false, refusal: 'key-history', histories: { held: held!.authorityChain, theirs: frame.authorityChain } };
  const chain = history === 'longer' ? frame.authorityChain : held!.authorityChain;
  const authorizedBy = await readBy(activeKeys(chain));
  if (authorizedBy === null || !activeKeys(chain).some((k) => k.keyId === authorizedBy)) return { ok: false, refusal: 'passkey-retired' };
  let value: Value;
  try {
    value = await valueFrom(top, frame);
  } catch {
    return { ok: false, refusal: 'body-malformed' };
  }
  return { ok: true, value: { ...value, authorizedBy }, authorizedBy, previous: envelope.previous, history };
}
