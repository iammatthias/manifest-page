/**
 * What link.inspect's steps share across link formats (MP2-070): the content-policy seam (step 9),
 * the options, the entry check (step 7), the content check (steps 8 and 9), and the pipeline's
 * guards. The pipeline over a link is link.ts.
 *
 * Step 9's HTML check is injected as a ContentPolicy so this package carries no HTML parser. The
 * policy reports the images a document shows, and assessContent enforces that they equal the
 * edition's assetHashes (MP2-042). Without a policy the result is `verified-unchecked-content`, never rendered.
 *
 * Expiry (MP2-156) is the last judgment, after content: the caller gives the time (`now`, epoch
 * milliseconds) because nothing in this package reads a clock.
 */
import { decodeBase64Url } from '../base64url';
import { fail, pointer, ProtocolError } from '../errors';
import { Deadline } from '../inspect';
import { LIMITS } from '../limits';
import { checkRaster } from '../raster';
import { publicationIdOf, type AssetRecord, type Digest, type DocumentRecord, type SourceRecord, type Timestamp } from '../records';
import type { VerifierProfile } from '../webauthn';
import type { LinkTransport } from './codec';
import type { Link } from './link';
import { inclusionRanges, leafHash, Subtrees, verifyInclusion } from './tree';
import type { EditionRecord2, Head, LinkRecord, PublicationRecord2 } from './types';

// ---- The content-policy seam (step 9) ----

export type LinkContentPolicyInput = {
  hash: Digest;
  document: DocumentRecord;
  /** The editions that render this document in this link. */
  editions: readonly EditionRecord2[];
};

/** `assetHashes` are the images the document shows; MP2-042 requires them to equal each edition's assetHashes. */
export type LinkContentPolicyVerdict = { ok: true; assetHashes: readonly Digest[] } | { ok: false; code: 'CONTENT_POLICY_VIOLATION'; message: string };

export type LinkContentPolicy = (input: LinkContentPolicyInput) => LinkContentPolicyVerdict | Promise<LinkContentPolicyVerdict>;

export type InspectLinkOptions = {
  profile: VerifierProfile;
  /**
   * The verifier's clock: milliseconds since 1970 (`Date.now()`), required. Entry expiry (MP2-156) is
   * judged against it and only it. A value that is not a finite number is a TypeError, never "not expired".
   */
  now: number;
  contentPolicy?: LinkContentPolicy | undefined;
  signal?: AbortSignal | undefined;
  /** The origin whose /read links this reader decodes. Defaults to the production reader. */
  readerOrigin?: string | undefined;
  /** A processing ceiling below the 10-second limit; larger values are clamped to it. */
  processingMilliseconds?: number | undefined;
};

// ---- Results ----

/** The link's edition: its records, each authenticated by a hash reference from the head. */
export type ReadableEdition = {
  index: number;
  sequence: number;
  hash: Digest;
  edition: EditionRecord2;
  publication: PublicationRecord2;
  document: DocumentRecord;
  assets: AssetRecord[];
  source: SourceRecord | null;
};

/**
 * MP2-156. Valid in every other way, but the link's own entry is past its `expiresAt` (by more than 300 s at
 * the caller's `now`). Not a fault. It carries nothing of the entry: no VerifiedLink, so no caller can show its title or body.
 */
export type ExpiredLinkInspection = { status: 'expired'; cryptographicValid: true; expiresAt: Timestamp };

// ---- Pipeline ----

const limitReached = () => new ProtocolError('PROCESSING_LIMIT', 'link validation was cancelled or exceeded 10 seconds');

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) deepFreeze(member);
    Object.freeze(value);
  }
  return value;
}

/** Copies the caller's bytes before the first await, so later changes to them cannot reach the inspection. */
const snapshot = (transport: LinkTransport): LinkTransport => (transport.form === 'url' ? { form: 'url', url: String(transport.url) } : { form: transport.form, bytes: transport.bytes.slice() });

/** Copies the caller's bytes; exported for the inspection in link.ts. */
export { snapshot as snapshotTransport, deepFreeze, limitReached };

const recordPath = (i: number) => pointer('/records', i);

/** A carried PublicationRecord must be this publication's (MP2-012, MP2-032). */
async function checkPublication(record: PublicationRecord2, head: Head, path: string) {
  if ((await publicationIdOf(record.publisherId, record.seed)) !== record.publicationId) {
    fail('INVALID_HASH', 'publicationId does not derive from publisherId and seed', pointer(path, 'publicationId'));
  }
  if (record.publisherId !== head.publisherId || record.publicationId !== head.publicationId) {
    fail('SCHEMA_INVALID', 'a carried PublicationRecord belongs to another publication', path);
  }
}

/** Version 1 section 3.2 across versions: a held predecessor must be the previous revision. */
export function checkRevisions(held: ReadonlyMap<Digest, LinkRecord>, path: string) {
  for (const record of held.values()) {
    if (record.kind !== 'publication' || record.previous === null) continue;
    const prior = held.get(record.previous);
    if (prior === undefined) continue;
    if (prior.kind !== 'publication' || prior.publisherId !== record.publisherId || prior.publicationId !== record.publicationId || prior.seed !== record.seed || prior.revision + 1 !== record.revision) {
      fail('SCHEMA_INVALID', 'a held prior publication revision does not continue this one', path);
    }
  }
}

/**
 * Step 7, in the design's order: the single entry (MP2-041) and its
 * publication (MP2-022), the reference closure with each record in the role it is named for
 * (MP2-042), the inclusion path against the signed size (MP2-021), and `previous` where the path
 * shows leaf i-1 (MP2-023).
 */
export async function verifyEntry(link: Pick<Link, 'head' | 'records' | 'path'>, publisherHash: Digest, hashes: readonly Digest[], byHash: ReadonlyMap<Digest, LinkRecord>, subtrees: Subtrees): Promise<ReadableEdition> {
  const { head } = link;
  const editions = link.records.flatMap((record, i) => (record.kind === 'edition' ? [i] : []));
  if (editions.length !== 1) fail('SCHEMA_INVALID', `a link carries exactly one edition, not ${editions.length}`, '/records');
  const at = editions[0]!;
  const edition = link.records[at] as EditionRecord2;
  const hash = hashes[at]!;
  if (edition.publisherId !== head.publisherId || edition.publicationId !== head.publicationId) {
    fail('SCHEMA_INVALID', 'the edition belongs to another publication', recordPath(at));
  }

  // Each record is named by the head or the entry, in a role its kind fills.
  const roles = new Map<Digest, Set<LinkRecord['kind']>>();
  const name = (h: Digest | null, kind: LinkRecord['kind']) => h !== null && roles.set(h, (roles.get(h) ?? new Set()).add(kind));
  name(publisherHash, 'publisher');
  name(head.publicationHash, 'publication');
  name(hash, 'edition');
  name(edition.publicationHash, 'publication');
  name(edition.documentHash, 'document');
  for (const asset of edition.assetHashes) name(asset, 'asset');
  name(edition.sourceHash, 'source');
  for (const [i, record] of link.records.entries()) {
    const role = roles.get(hashes[i]!);
    if (!role) fail('SCHEMA_INVALID', 'a record is named by neither the head nor the edition', recordPath(i));
    if (!role.has(record.kind) || role.size > 1) fail('SCHEMA_INVALID', 'a record is named in a role its kind does not fill', recordPath(i));
  }
  const document = byHash.get(edition.documentHash);
  if (document === undefined) fail('MISSING_CONTENT', 'the edition document is required', pointer(recordPath(at), 'documentHash'));
  const publication = byHash.get(edition.publicationHash);
  if (publication === undefined) fail('MISSING_CONTENT', "the edition's own PublicationRecord is required", pointer(recordPath(at), 'publicationHash'));
  const assets = edition.assetHashes.map((h, i) => byHash.get(h) ?? fail('MISSING_CONTENT', 'an edition image is required', pointer(recordPath(at), 'assetHashes', i)));
  if (edition.publicationHash !== head.publicationHash) await checkPublication(publication as PublicationRecord2, head, recordPath(hashes.indexOf(edition.publicationHash)));
  const source = edition.sourceHash === null ? null : ((byHash.get(edition.sourceHash) as SourceRecord | undefined) ?? null);

  // Inclusion (MP2-021): the index from the record, the size from the signed head.
  const index = edition.sequence - 1;
  if (index >= head.size) fail('INVALID_PROOF', `edition ${edition.sequence} is outside a head of ${head.size}`, pointer(recordPath(at), 'sequence'));
  const leaf = decodeBase64Url(hash);
  const path = link.path.map(decodeBase64Url);
  if (!(await verifyInclusion({ leaf, index, size: head.size, path, root: subtrees.root }))) fail('INVALID_PROOF', 'the inclusion path does not reach the head root', '/path');
  // MP2-023: at an odd index the first sibling is leaf i-1, so `previous` is checkable.
  if (index % 2 === 1 && (await leafHash(decodeBase64Url(edition.previous!))).some((byte, i) => byte !== path[0]![i])) {
    fail('INVALID_PROOF', 'previous disagrees with the leaf before this edition', pointer(recordPath(at), 'previous'));
  }
  subtrees.learn({ start: index, size: 1 }, await leafHash(leaf));
  inclusionRanges(head.size, index).forEach((range, i) => subtrees.learn(range, path[i]!));

  return {
    index,
    sequence: edition.sequence,
    hash,
    edition,
    publication: publication as PublicationRecord2,
    document: document as DocumentRecord,
    assets: assets as AssetRecord[],
    source,
  };
}

/**
 * Steps 8 and 9 over every edition the link can show. Step 8: the declared pixels of every distinct
 * asset, then each raster's structure, before anything is decoded (INVALID_ASSET). Step 9: each
 * distinct document through the policy, and the used-asset rule for every edition that renders it
 * (CONTENT_POLICY_VIOLATION). Returns the failure, or null.
 */
export async function assessContent(verified: { entry: ReadableEdition }, policy: LinkContentPolicy | undefined, deadline: Deadline): Promise<ProtocolError | null> {
  const editions = [verified.entry];
  const assets = new Map<Digest, AssetRecord>();
  for (const edition of editions) edition.edition.assetHashes.forEach((h, i) => assets.set(h, edition.assets[i]!));
  const pixels = [...assets.values()].reduce((sum, a) => sum + a.width * a.height, 0);
  if (pixels > LIMITS.bundleAssetPixels) return new ProtocolError('INVALID_ASSET', 'the link’s images exceed 12 million pixels in total');
  for (const [hash, asset] of assets) {
    let bytes: Uint8Array;
    try {
      bytes = decodeBase64Url(asset.data);
    } catch {
      return new ProtocolError('INVALID_ASSET', `asset ${hash} data is not Base64url`);
    }
    const result = checkRaster(asset, bytes);
    if (!result.ok) return new ProtocolError('INVALID_ASSET', `asset ${hash} failed the raster check: ${result.problem}`);
  }
  deadline.check();
  if (policy === undefined) return null;

  const documents = new Map<Digest, { document: DocumentRecord; editions: EditionRecord2[] }>();
  for (const { edition, document } of editions) {
    const held = documents.get(edition.documentHash) ?? { document, editions: [] };
    held.editions.push(edition);
    documents.set(edition.documentHash, held);
  }
  for (const [hash, { document, editions: rendering }] of documents) {
    const verdict = await deadline.race(policy({ hash, document, editions: rendering }));
    if (!verdict.ok) return new ProtocolError('CONTENT_POLICY_VIOLATION', verdict.message);
    const shown = new Set(verdict.assetHashes);
    for (const edition of rendering) {
      const listed = new Set(edition.assetHashes);
      if (shown.size !== listed.size || [...shown].some((h) => !listed.has(h))) {
        return new ProtocolError('CONTENT_POLICY_VIOLATION', `edition ${edition.sequence} lists images its document does not show, or shows images it does not list`);
      }
    }
  }
  return null;
}
