/**
 * bundle.inspect (MP-PRO-070). Steps 1-7 and 9 run here; step 8, the inert HTML and raster
 * policy, is injected as a ContentPolicy so this package carries no HTML parser or image decoder.
 *
 * Transported and cached records meet in one assessment. After steps 1-7 pass for the transported
 * records, the cache supplies the rest of each listed edition's closure. Every record is then
 * rechecked against the merged set, the pixel budget counts both sources before any raster work,
 * and the policy sees every rendering context. A failure involving only transported records is
 * fatal; one involving a cached record makes the affected editions unavailable, since local cache
 * data changes availability, not signature status (PROTOCOL.md section 6).
 */
import { compareDigests, requireProof, verifyAuthorityChain, type VerifiedAuthority } from './authority';
import { decodeBase64Url } from './base64url';
import { decodeTransport, parseCanonicalJson, type Transport } from './codec';
import { fail, pointer, ProtocolError, type ErrorCode } from './errors';
import { canonicalize, parseProtocolJson, type JsonValue } from './json';
import { LIMITS } from './limits';
import { verifyInclusion } from './merkle';
import {
  publicationIdOf,
  recordHash,
  snapshotHash,
  type AssetRecord,
  type Bundle,
  type ContentKind,
  type ContentRecord,
  type Digest,
  type DocumentRecord,
  type EditionListing,
  type EditionRecord,
  type ManifestRecord,
  type PublisherRecord,
} from './records';
import { parseBundle, parseContentRecord } from './schema';
import type { VerifierProfile } from './webauthn';

// ---- The seam for the content-policy worker (step 8) ----

/** One document or asset to validate, with the context its rules need. */
export type ContentPolicyInput = {
  hash: Digest;
  record: DocumentRecord | AssetRecord;
  /** The editions rendering this record in this context, so asset usage can be matched to assetHashes. */
  editions: readonly EditionRecord[];
  /** The signed catalog, so manifest-edition links can be matched to listed hashes. */
  manifest: ManifestRecord;
  /** Every authenticated record available for this inspection. */
  records: ReadonlyMap<Digest, ContentRecord>;
};

export type ContentPolicyVerdict =
  | { ok: true }
  | { ok: false; code: 'CONTENT_POLICY_VIOLATION' | 'INVALID_ASSET'; message: string };

export type ContentPolicy = (input: ContentPolicyInput) => ContentPolicyVerdict | Promise<ContentPolicyVerdict>;

/**
 * A local content-addressed cache. Each value is copied, frozen, re-parsed and rehashed at lookup,
 * so later changes to the adapter's objects cannot reach an inspection.
 */
export type RecordCache = { get(hash: Digest): unknown };

export type InspectOptions = {
  profile: VerifierProfile;
  /** Step 8. Without it the result is `verified-unchecked-content`, which must not be rendered. */
  contentPolicy?: ContentPolicy | undefined;
  cache?: RecordCache | undefined;
  signal?: AbortSignal | undefined;
  /** The origin whose /read links this reader decodes. Defaults to the production reader. */
  readerOrigin?: string | undefined;
  /** A processing ceiling below the 10-second limit; larger values are clamped to it. */
  processingMilliseconds?: number | undefined;
};

// ---- Results ----

export type Diagnostic = {
  /** MISSING_CONTENT and the record-check codes mark an unavailable edition; CONTINUITY_UNVERIFIED an absent predecessor. */
  code: Extract<
    ErrorCode,
    | 'MISSING_CONTENT'
    | 'CONTINUITY_UNVERIFIED'
    | 'SCHEMA_INVALID'
    | 'INVALID_HASH'
    | 'INVALID_AUTHORITY'
    | 'INVALID_ASSET'
    | 'CONTENT_POLICY_VIOLATION'
    | 'SIZE_LIMIT'
  >;
  subject: Digest;
  message: string;
};

export type VerifiedBundle = {
  bundle: Bundle;
  snapshotHash: Digest;
  publisherId: Digest;
  publisher: PublisherRecord;
  manifest: ManifestRecord;
  authority: VerifiedAuthority;
  /** Number of transported records. */
  recordCount: number;
  /** Transported records plus cached records that passed every check; cached ones are frozen. */
  records: ReadonlyMap<Digest, ContentRecord>;
  /** The URL's e parameter, else featuredEdition, else the first listed edition. */
  selectedEdition: Digest | null;
  /** Software and real authenticators are indistinguishable here; only a ceremony test can claim this. */
  realPasskeyCeremonyValidated: false;
};

/** Listed editions in manifest order, split by whether every rendering dependency is present and valid. */
export type Availability = { available: Digest[]; unavailable: Digest[] };

type Readable = {
  cryptographicValid: true;
  verified: VerifiedBundle;
  availability: Availability;
  diagnostics: Diagnostic[];
};

/** The result of an inspection with a content policy. */
export type Inspection =
  /** Steps 1-7 failed, or processing hit its limit. Nothing in the bundle may be rendered or committed. */
  | { status: 'rejected'; error: ProtocolError }
  | { status: 'content-rejected'; cryptographicValid: true; error: ProtocolError; verified: VerifiedBundle }
  /** The normal verified-reading state: a content policy checked every available document and asset. */
  | ({ status: 'verified'; contentPolicyValidated: true } & Readable);

/** Without a content policy: signatures and structure hold, but content was never checked. Never render it. */
export type UncheckedInspection = { status: 'verified-unchecked-content'; contentPolicyValidated: false } & Readable;

// ---- Pipeline ----

const limitReached = () => new ProtocolError('PROCESSING_LIMIT', 'bundle validation was cancelled or exceeded 10 seconds');

/**
 * The processing ceiling and the caller's cancellation as one signal. The whole inspection and each
 * awaited external call are raced against it, and every step checks it, so no result is returned
 * after it fires. Synchronous work cannot be interrupted on the same thread; the reader runs
 * inspections in a Worker that the page terminates at the ceiling.
 */
export class Deadline {
  readonly #controller = new AbortController();
  readonly #until: number;
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly #caller: AbortSignal | undefined;
  readonly #onAbort = () => this.#controller.abort();

  constructor(caller: AbortSignal | undefined, milliseconds: number = LIMITS.bundleProcessingMilliseconds) {
    const budget = Math.max(0, Math.min(milliseconds, LIMITS.bundleProcessingMilliseconds));
    this.#until = Date.now() + budget;
    this.#timer = setTimeout(this.#onAbort, budget);
    this.#caller = caller;
    if (caller?.aborted) this.#controller.abort();
    caller?.addEventListener('abort', this.#onAbort, { once: true });
  }

  get signal() {
    return this.#controller.signal;
  }

  get expired() {
    return this.#controller.signal.aborted || Date.now() > this.#until;
  }

  check() {
    if (this.expired) throw limitReached();
  }

  /** Awaits external work, failing with PROCESSING_LIMIT as soon as the deadline fires. */
  async race<T>(work: T | Promise<T>): Promise<T> {
    // Work abandoned by an expired deadline must not surface later as an unhandled rejection.
    if (work instanceof Promise) work.catch(() => {});
    this.check();
    let stop = () => {};
    const stopped = new Promise<never>((_, reject) => {
      stop = () => reject(limitReached());
      this.signal.addEventListener('abort', stop, { once: true });
    });
    try {
      return await Promise.race([work, stopped]);
    } finally {
      this.signal.removeEventListener('abort', stop);
      this.check();
    }
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#caller?.removeEventListener('abort', this.#onAbort);
  }
}

/**
 * Inspects a bundle. Only a call with a content policy can return the `verified` reading state;
 * without one, a bundle that passes steps 1-7 and 9 is `verified-unchecked-content`.
 */
export function inspectBundle(transport: Transport, options: InspectOptions & { contentPolicy: ContentPolicy }): Promise<Inspection>;
export function inspectBundle(transport: Transport, options: InspectOptions): Promise<Inspection | UncheckedInspection>;
export async function inspectBundle(transport: Transport, options: InspectOptions): Promise<Inspection | UncheckedInspection> {
  const deadline = new Deadline(options.signal, options.processingMilliseconds);
  try {
    // The whole run is raced, so no awaited step, cryptography included, can delay the ceiling.
    // Work still pending when it fires fails its next checkpoint and its result is discarded.
    return await deadline.race(inspect(transport, options, deadline));
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error;
    return { status: 'rejected', error: deadline.expired ? limitReached() : error };
  } finally {
    deadline.dispose();
  }
}

async function inspect(transport: Transport, options: InspectOptions, deadline: Deadline): Promise<Inspection | UncheckedInspection> {
  deadline.check();
  const { json, edition } = await decodeTransport(transport, { readerOrigin: options.readerOrigin, signal: deadline.signal }); // steps 1-2
  deadline.check();
  const bundle = parseBundle(parseCanonicalJson(json)); // step 3
  checkDeclaredSizes(bundle);
  deadline.check();
  const verified = await verifyBundle(bundle, edition, options.profile, () => deadline.check()); // steps 4-7
  const loaded = await loadClosure(verified, options.cache, deadline); // step 9, loading
  const assessed = await assess(verified, loaded.known, options.contentPolicy, deadline); // steps 8 and 9
  if (!assessed.ok) return { status: 'content-rejected', cryptographicValid: true, error: assessed.error, verified };
  const readable = {
    cryptographicValid: true as const,
    verified: { ...verified, records: assessed.records },
    availability: assessed.availability,
    diagnostics: [...assessed.diagnostics, ...loaded.diagnostics],
  };
  return options.contentPolicy === undefined
    ? { status: 'verified-unchecked-content', contentPolicyValidated: false, ...readable }
    : { status: 'verified', contentPolicyValidated: true, ...readable };
}

/**
 * Limits the parsed bytes already decide, checked before any hashing or signature work (section 7).
 * The schema bounds each field; this adds the cumulative pixel budget over the declared sizes of
 * every transported asset entry. The claimed hashes are unverified here, so nothing is deduplicated
 * by them; a valid bundle's entries are unique anyway.
 */
function checkDeclaredSizes(bundle: Bundle) {
  const pixels = bundle.records.reduce((sum, { record }) => (record.kind === 'asset' ? sum + record.width * record.height : sum), 0);
  if (pixels > LIMITS.bundleAssetPixels) fail('SIZE_LIMIT', 'assets exceed 12 million pixels in total', '/records');
}

async function verifyBundle(
  bundle: Bundle,
  selected: Digest | null,
  profile: VerifierProfile,
  checkpoint: () => void,
): Promise<VerifiedBundle> {
  const { snapshot, records: entries } = bundle;
  const records = new Map(entries.map((entry) => [entry.hash, entry.record]));
  const at = (hash: Digest) => pointer('/records', entries.findIndex((entry) => entry.hash === hash), 'record');

  // Step 4: identities and the authority chain.
  const publisher = records.get(snapshot.publisherHash);
  if (publisher?.kind !== 'publisher') fail('MISSING_CONTENT', 'the PublisherRecord is required', '/snapshot/publisherHash');
  const authority = await verifyAuthorityChain(publisher, bundle.authorityChain, profile, '/authorityChain', at(snapshot.publisherHash));
  checkpoint();

  // Step 5: the snapshot binding and its authorization.
  if (
    snapshot.publisherId !== publisher.publisherId ||
    snapshot.publisherHash !== authority.body.publisherHash ||
    snapshot.authorityHash !== authority.authorityHash
  ) {
    fail('INVALID_AUTHORITY', 'the snapshot is not bound to the carried authority chain', '/snapshot');
  }
  const signer = authority.keys.get(bundle.authorization.keyId);
  if (signer === undefined) fail('INVALID_AUTHORITY', 'the snapshot signer is not an active key', '/authorization/keyId');
  const hash = await snapshotHash(snapshot);
  await requireProof(bundle.authorization, { purpose: 'snapshot', commitmentHash: hash, key: signer }, profile, '/authorization');
  checkpoint();

  // Step 6: record hashes and membership. Records and leaves share one sort order, so indices rise.
  const root = decodeBase64Url(snapshot.treeRoot);
  for (const [i, entry] of entries.entries()) {
    const previous = entries[i - 1];
    if (previous && (compareDigests(previous.hash, entry.hash) >= 0 || previous.proof.index >= entry.proof.index)) {
      fail('INVALID_PROOF', 'records must be unique and sorted by raw hash', pointer('/records', i));
    }
    if ((await recordHash(entry.record)) !== entry.hash) fail('INVALID_HASH', 'record hash mismatch', pointer('/records', i));
    const included = await verifyInclusion({
      leaf: decodeBase64Url(entry.hash),
      index: entry.proof.index,
      leafCount: snapshot.leafCount,
      siblings: entry.proof.siblings.map(decodeBase64Url),
      root,
    });
    if (!included) fail('INVALID_PROOF', 'inclusion proof does not reach the tree root', pointer('/records', i));
  }
  if (entries.length === snapshot.leafCount && entries.some((entry, i) => entry.proof.index !== i)) {
    fail('INVALID_PROOF', 'a complete snapshot must carry every leaf in order', '/records');
  }
  checkpoint();

  // Step 7: relationships, catalog and available lineage.
  const manifest = records.get(snapshot.manifestHash);
  if (manifest?.kind !== 'manifest') fail('MISSING_CONTENT', 'the ManifestRecord is required', '/snapshot/manifestHash');
  if (manifest.publisherId !== snapshot.publisherId) fail('INVALID_AUTHORITY', 'the manifest belongs to another publisher', pointer(at(snapshot.manifestHash), 'publisherId'));
  for (const [i, { record }] of entries.entries()) {
    const problem = await recordProblem(record, records, snapshot.publisherId);
    if (problem) fail(problem.code, problem.message, pointer('/records', i, 'record'));
  }
  validateCatalog(manifest, records, snapshot.publisherId, at(snapshot.manifestHash));

  const listed = manifest.publications.flatMap((listing) => listing.editions.map((item) => item.editionHash));
  if (selected !== null && !listed.includes(selected)) fail('INVALID_TRANSPORT', 'the selected edition is not in the signed manifest');

  return {
    bundle,
    snapshotHash: hash,
    publisherId: snapshot.publisherId,
    publisher,
    manifest,
    authority,
    recordCount: entries.length,
    records,
    selectedEdition: selected ?? manifest.featuredEdition ?? listed[0] ?? null,
    realPasskeyCeremonyValidated: false,
  };
}

type Problem = Reason | null;

/**
 * Checks that hold for a record wherever it came from, against whatever records are present.
 * Transported records turn a problem into a fatal error; cached ones become unavailable.
 */
async function recordProblem(record: ContentRecord, records: ReadonlyMap<Digest, ContentRecord>, publisherId: Digest): Promise<Problem> {
  const own = (code: Reason['code'], message: string): Reason => ({ code, message });
  switch (record.kind) {
    case 'asset':
      return decodeBase64Url(record.data).length !== record.byteLength ? own('INVALID_ASSET', 'asset byteLength mismatch') : null;
    case 'publication': {
      if (record.publicationId !== (await publicationIdOf(record.publisherId, record.seed))) {
        return own('INVALID_HASH', 'publicationId does not match publisherId and seed');
      }
      if (record.publisherId !== publisherId) return own('SCHEMA_INVALID', 'publication belongs to another publisher');
      const prior = record.previous === null ? undefined : records.get(record.previous);
      if (
        prior !== undefined &&
        (prior.kind !== 'publication' ||
          prior.publisherId !== record.publisherId ||
          prior.publicationId !== record.publicationId ||
          prior.seed !== record.seed ||
          prior.revision + 1 !== record.revision)
      ) {
        return own('SCHEMA_INVALID', 'available prior publication revision does not continue this one');
      }
      return null;
    }
    case 'edition': {
      if (record.publisherId !== publisherId) return own('SCHEMA_INVALID', 'edition belongs to another publisher');
      const assets = record.assetHashes;
      if (!assets.every((h, i) => i === 0 || compareDigests(assets[i - 1]!, h) < 0)) {
        return own('SCHEMA_INVALID', 'assetHashes must be sorted by raw digest bytes');
      }
      const config = records.get(record.publicationHash);
      if (config && (config.kind !== 'publication' || config.publicationId !== record.publicationId || config.publisherId !== publisherId)) {
        return own('SCHEMA_INVALID', 'edition references another publication configuration');
      }
      const references: Array<[Digest | null, ContentKind]> = [
        [record.documentHash, 'document'],
        [record.sourceHash, 'source'],
        ...assets.map((h): [Digest, ContentKind] => [h, 'asset']),
      ];
      if (references.some(([h, kind]) => h !== null && records.has(h) && records.get(h)!.kind !== kind)) {
        return own('SCHEMA_INVALID', 'edition reference has the wrong record kind');
      }
      const prior = record.previous === null ? undefined : records.get(record.previous);
      if (
        prior !== undefined &&
        (prior.kind !== 'edition' ||
          prior.publicationId !== record.publicationId ||
          prior.publisherId !== record.publisherId ||
          prior.sequence + 1 !== record.sequence)
      ) {
        return own('SCHEMA_INVALID', 'available predecessor edition does not continue this one');
      }
      return null;
    }
    case 'manifest':
      return record.publisherId !== publisherId ? own('INVALID_AUTHORITY', 'manifest belongs to another publisher') : null;
    default:
      return null;
  }
}

const listingMismatch = (edition: EditionRecord, item: EditionListing, publicationId: Digest) =>
  edition.publicationId !== publicationId ||
  edition.sequence !== item.sequence ||
  edition.title !== item.title ||
  edition.createdAt !== item.createdAt;

function validateCatalog(manifest: ManifestRecord, records: ReadonlyMap<Digest, ContentRecord>, publisherId: Digest, path: string) {
  const publications = new Set<Digest>();
  const editions = new Set<Digest>();
  for (const [p, listing] of manifest.publications.entries()) {
    const at = pointer(path, 'publications', p);
    if (publications.has(listing.publicationId)) fail('SCHEMA_INVALID', 'duplicate catalog publication', at);
    publications.add(listing.publicationId);
    const config = records.get(listing.publicationHash);
    if (config?.kind !== 'publication' || config.publicationId !== listing.publicationId || config.publisherId !== publisherId) {
      fail('MISSING_CONTENT', 'the catalog publication configuration is required', pointer(at, 'publicationHash'));
    }
    if (listing.head !== null && !listing.editions.some((item) => item.editionHash === listing.head)) {
      fail('SCHEMA_INVALID', 'the catalog head is not listed', pointer(at, 'head'));
    }
    for (const [e, item] of listing.editions.entries()) {
      if (editions.has(item.editionHash)) fail('SCHEMA_INVALID', 'duplicate catalog edition', pointer(at, 'editions', e));
      editions.add(item.editionHash);
      const edition = records.get(item.editionHash);
      if (edition && (edition.kind !== 'edition' || listingMismatch(edition, item, listing.publicationId))) {
        fail('SCHEMA_INVALID', 'edition does not match its catalog listing', pointer(at, 'editions', e));
      }
    }
  }
  if (manifest.featuredEdition !== null && !editions.has(manifest.featuredEdition)) {
    fail('SCHEMA_INVALID', 'the featured edition is not listed', pointer(path, 'featuredEdition'));
  }
}

// ---- Steps 8 and 9 over transported and cached records together ----

type Origin = 'transported' | 'cached';

/** Why an edition cannot be rendered. */
type Reason = { code: Diagnostic['code']; message: string };

const MISSING: Reason = { code: 'MISSING_CONTENT', message: 'edition or a dependency is unavailable' };
const CONTRADICTED: Reason = { code: 'SCHEMA_INVALID', message: 'a signed reference names a record of another kind' };

/**
 * Every record this inspection knows, by hash, with where it came from. Transported records come
 * first. `wanted` holds the kinds a signed reference asked a cached record to be; a cached record
 * whose own kind is not among them only contradicts its references and is never used as content.
 */
type Known = Map<Digest, { record: ContentRecord; origin: Origin; wanted: Set<ContentKind> }>;

const usableAsItself = ({ record, origin, wanted }: { record: ContentRecord; origin: Origin; wanted: Set<ContentKind> }) =>
  origin === 'transported' || wanted.has(record.kind);

const dependencies = (edition: EditionRecord): Array<[Digest, ContentKind]> => [
  [edition.publicationHash, 'publication'],
  [edition.documentHash, 'document'],
  ...edition.assetHashes.map((h): [Digest, ContentKind] => [h, 'asset']),
  ...(edition.sourceHash === null ? [] : [[edition.sourceHash, 'source'] as [Digest, ContentKind]]),
];

const listedEditions = (manifest: ManifestRecord) =>
  manifest.publications.flatMap((listing) => listing.editions.map((item) => ({ item, publicationId: listing.publicationId })));

/** Editions among `records` that reference `hash` as their document or an asset. */
const referencing = (hash: Digest, records: ReadonlyMap<Digest, ContentRecord>) =>
  [...records.values()].filter(
    (r): r is EditionRecord => r.kind === 'edition' && (r.documentHash === hash || r.assetHashes.includes(hash)),
  );

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) deepFreeze(member);
    Object.freeze(value);
  }
  return value;
}

/**
 * Copies a cached value into frozen protocol JSON, then parses and hashes that copy. Only the copy
 * is used afterwards, so the adapter's object can change without reaching the inspection. A record
 * that hashes correctly is returned whatever its kind: a signed reference to a record of another
 * kind is a contradiction the record checks must see, not an absent record.
 */
async function authenticate(value: unknown, hash: Digest): Promise<ContentRecord | undefined> {
  let copy: unknown;
  try {
    copy = deepFreeze(parseProtocolJson(canonicalize(value as JsonValue)));
  } catch {
    return undefined;
  }
  try {
    const record = parseContentRecord(copy);
    return (await recordHash(record)) === hash ? record : undefined;
  } catch (error) {
    if (error instanceof ProtocolError) return undefined;
    throw error;
  }
}

/**
 * Step 9, loading: fills each listed edition's closure and one hop of lineage from the cache.
 * Only records the signed snapshot references by hash are looked up.
 */
async function loadClosure(verified: VerifiedBundle, cache: RecordCache | undefined, deadline: Deadline) {
  const known: Known = new Map(
    [...verified.records].map(([hash, record]) => [hash, { record, origin: 'transported' as const, wanted: new Set<ContentKind>() }]),
  );
  const diagnostics: Diagnostic[] = [];
  const load = async (hash: Digest, kind: ContentKind) => {
    const present = known.get(hash);
    if (present !== undefined) {
      present.wanted.add(kind);
      return present.record;
    }
    if (cache === undefined) return undefined;
    const value = await deadline.race(cache.get(hash));
    const record = value === undefined ? undefined : await authenticate(value, hash);
    deadline.check();
    if (record !== undefined) known.set(hash, { record, origin: 'cached', wanted: new Set([kind]) });
    return record;
  };

  for (const { item, publicationId } of listedEditions(verified.manifest)) {
    const edition = await load(item.editionHash, 'edition');
    if (edition?.kind !== 'edition' || listingMismatch(edition, item, publicationId)) continue;
    for (const [hash, kind] of dependencies(edition)) await load(hash, kind);
  }
  // A present predecessor is checked with the other records; only an absent one is unverified.
  for (const entry of [...known.values()].filter(usableAsItself)) {
    const { record } = entry;
    if ((record.kind === 'edition' || record.kind === 'publication') && record.previous !== null) {
      if ((await load(record.previous, record.kind)) === undefined) {
        diagnostics.push({ code: 'CONTINUITY_UNVERIFIED', subject: record.previous, message: `${record.kind} predecessor is unavailable` });
      }
    }
  }
  const { previous } = verified.bundle.snapshot;
  if (previous !== null) {
    diagnostics.push({ code: 'CONTINUITY_UNVERIFIED', subject: previous, message: 'snapshot ancestry is checked against the local project' });
  }
  return { known, diagnostics };
}

/**
 * Steps 8 and 9 over the merged records: record checks, the cumulative pixel budget, then the
 * content policy for every rendering context, then availability.
 */
async function assess(verified: VerifiedBundle, known: Known, policy: ContentPolicy | undefined, deadline: Deadline) {
  const { manifest, publisherId } = verified;
  const merged = new Map([...known].map(([hash, { record }]) => [hash, record]));

  // Transported records already passed these checks among themselves, so a problem found now
  // involves a cached record.
  const problems = new Map<Digest, Reason>();
  for (const [hash, { record }] of known) {
    const problem = await recordProblem(record, merged, publisherId);
    if (problem) problems.set(hash, problem);
  }
  deadline.check();

  // Each distinct asset counts once. Transported assets fit (step 7); cached ones are admitted in
  // load order while the total stays within the budget, before any raster work.
  let pixels = 0;
  for (const [hash, entry] of known) {
    const { record, origin } = entry;
    if (record.kind !== 'asset' || problems.has(hash) || !usableAsItself(entry)) continue;
    const area = record.width * record.height;
    if (origin === 'cached' && pixels + area > LIMITS.bundleAssetPixels) {
      problems.set(hash, { code: 'SIZE_LIMIT', message: 'cached assets would exceed 12 million decoded pixels in total' });
    } else {
      pixels += area;
    }
  }

  const usable = new Map([...merged].filter(([hash]) => !problems.has(hash)));
  const verdict = (hash: Digest, record: DocumentRecord | AssetRecord, editions: readonly EditionRecord[]) =>
    deadline.race(policy!({ hash, record, editions, manifest, records: usable }));

  // Step 8 for transported content, in the context of the transported editions. Fatal.
  if (policy !== undefined) {
    for (const [i, { hash, record }] of verified.bundle.records.entries()) {
      if (record.kind !== 'document' && record.kind !== 'asset') continue;
      const result = await verdict(hash, record, referencing(hash, verified.records));
      if (!result.ok) {
        return { ok: false as const, error: new ProtocolError(result.code, result.message, { fieldPath: pointer('/records', i, 'record') }) };
      }
    }
  }

  // Every rendering context that involves a cached record decides only that edition's availability.
  const passed = new Set<Digest>();
  const unusable = async (item: EditionListing, publicationId: Digest): Promise<Reason | null> => {
    const entry = known.get(item.editionHash);
    if (entry === undefined) return MISSING;
    if (entry.record.kind !== 'edition') return CONTRADICTED;
    const edition = entry.record;
    if (listingMismatch(edition, item, publicationId)) return { code: 'SCHEMA_INVALID', message: 'edition does not match its catalog listing' };
    const closure = [[item.editionHash, 'edition'] as [Digest, ContentKind], ...dependencies(edition)];
    for (const [hash, kind] of closure) {
      const dependency = known.get(hash);
      if (dependency === undefined) return MISSING;
      if (dependency.record.kind !== kind) return CONTRADICTED;
      const problem = problems.get(hash);
      if (problem) return problem;
    }
    if (policy === undefined) return null;
    for (const [hash] of closure) {
      const dependency = known.get(hash)!;
      const { record } = dependency;
      if (record.kind !== 'document' && record.kind !== 'asset') continue;
      if (entry.origin === 'transported' && dependency.origin === 'transported') continue;
      const result = await verdict(hash, record, [edition]);
      if (!result.ok) return { code: result.code, message: result.message };
      passed.add(hash);
    }
    return null;
  };

  const availability: Availability = { available: [], unavailable: [] };
  const diagnostics: Diagnostic[] = [];
  for (const { item, publicationId } of listedEditions(manifest)) {
    const reason = await unusable(item, publicationId);
    if (reason === null) {
      availability.available.push(item.editionHash);
    } else {
      availability.unavailable.push(item.editionHash);
      diagnostics.push({ code: reason.code, subject: item.editionHash, message: reason.message });
    }
  }

  // Cached records join the result only after passing every check, and content only after a policy context.
  const records = new Map(verified.records);
  for (const [hash, entry] of known) {
    const { record, origin } = entry;
    if (origin !== 'cached' || problems.has(hash) || !usableAsItself(entry)) continue;
    if (policy !== undefined && (record.kind === 'document' || record.kind === 'asset') && !passed.has(hash)) continue;
    records.set(hash, record);
  }
  return { ok: true as const, records: records as ReadonlyMap<Digest, ContentRecord>, availability, diagnostics };
}
