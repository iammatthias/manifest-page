/**
 * The one verification path: a `/read#v=2&p=` link or a pack file, checked by the protocol's inspectLink
 * (DESIGN.md 24.3 and 27.2: the key history, the head and the signature an active key of the publisher
 * made, its publication record, then the edition, its inclusion, document and images), with
 * this package's content policy as step 9. Nothing from the edition reaches the page before
 * inspectLink returns verified; then the result is mapped to the Opened shape the page reads.
 */
import { checkRaster, decodeBase64Url, encodeBase64Url, LIMITS, READER_URL, treatmentOf, type AssetRecord, type Digest } from '@manifest/protocol';
import { inspectLink, type LinkContentPolicy, type PublicationRecord2, type VerifiedLink as VerifiedLink } from '@manifest/protocol/v2';
import { hasVisibleContent, validateInertHtml, type InertNode } from '@manifest/content/reader';
import { keyHistory, type HeldRecord, type Listing, type Opened } from './opened';
import type { VerifiedAsset } from './policy';
import { payloadOf, toTransport, type ReaderSource } from './source';
import type { FormatRun, RunOptions } from './verification';

/**
 * Step 9: manifest-html/1, at least one visible content node (MP-CNT-001: an empty body is a
 * draft, never an edition), and the same refusal core's own check makes of a document that links to
 * another edition (the rule for such links is not written yet). The images a
 * document shows go back to inspectLink, which holds them to the edition's assetHashes.
 */
export function linkPolicy(documents: Map<Digest, readonly InertNode[]> = new Map()): LinkContentPolicy {
  return ({ hash, document }) => {
    const validated = validateInertHtml(document.html);
    if (!validated.ok) return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: `document failed manifest-html/1: ${validated.reason} (${validated.detail})` };
    if (!hasVisibleContent(validated.nodes)) return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'an edition has no visible content' };
    if (validated.editionHashes.length > 0) return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'a document cannot link to other editions yet' };
    documents.set(hash, validated.nodes);
    return { ok: true, assetHashes: validated.assetHashes };
  };
}

/** The pack as a link's `p`: the received one, or the file's bytes when they fit a link. */
function packOf(source: ReaderSource): string | null {
  if (source.kind === 'url') return payloadOf(source);
  if (source.bytes.length > LIMITS.urlCompressedBytes) return null;
  const pack = encodeBase64Url(source.bytes);
  return `${READER_URL}#v=2&p=${pack}`.length <= LIMITS.shareUrlCharacters ? pack : null;
}

export async function verifyLinkSource(source: ReaderSource, options: RunOptions): Promise<FormatRun> {
  const documents = new Map<Digest, readonly InertNode[]>();
  const assets = new Map<Digest, VerifiedAsset>();
  const inspection = await inspectLink(toTransport(source), {
    profile: options.profile,
    now: options.now,
    contentPolicy: linkPolicy(documents),
    signal: options.signal,
    processingMilliseconds: options.processingMilliseconds,
  });
  if (inspection.status === 'rejected') return { outcome: inspection, documents: new Map(), assets };
  // MP2-156: past its expiresAt. The protocol returns nothing of the entry, so nothing is opened or kept.
  if (inspection.status === 'expired') return { outcome: { status: 'expired', expiresAt: inspection.expiresAt }, documents: new Map(), assets };
  const opened = openedLink(inspection.verified, packOf(source));
  if (inspection.status === 'content-rejected') return { outcome: { status: 'content-rejected', error: inspection.error, opened: { ...opened, available: [] } }, documents: new Map(), assets };
  // inspectLink checked every image's structure (step 8); keep the checked bytes for rendering.
  const edition = inspection.verified.entry;
  edition.edition.assetHashes.forEach((hash, i) => {
    const asset = edition.assets[i]!;
    const bytes = decodeBase64Url(asset.data);
    const checked = checkRaster(asset, bytes);
    if (checked.ok) assets.set(hash, { mediaType: asset.mediaType, width: checked.width, height: checked.height, bytes, treatment: treatmentOf(asset), external: asset.v === 2 ? asset.external : null });
  });
  return { outcome: { status: 'verified', opened }, documents, assets };
}

/** A verified link as the page reads it. `pack` is the link's `p`, or null when it does not fit a link. */
export function openedLink(verified: VerifiedLink, pack: string | null): Opened {
  const { head, headHash } = verified;
  const listing = (hash: Digest, edition: { sequence: number; title: string; createdAt: string }): Listing => ({
    hash,
    publicationId: head.publicationId,
    sequence: edition.sequence,
    title: edition.title,
    createdAt: edition.createdAt,
  });
  const { entry } = verified;
  const listings = new Map<Digest, Listing>([[entry.hash, listing(entry.hash, entry.edition)]]);

  const records = new Map<Digest, HeldRecord>();
  records.set(head.publicationHash, verified.publication);
  const { hash, edition, publication, document, assets, source } = entry;
  records.set(hash, edition);
  records.set(edition.publicationHash, publication);
  records.set(edition.documentHash, document);
  edition.assetHashes.forEach((asset, i) => records.set(asset, assets[i] as AssetRecord));
  if (source && edition.sourceHash) records.set(edition.sourceHash, source);

  return {
    publisherId: head.publisherId,
    stateHash: headHash,
    selected: hash,
    publications: [{ publicationId: head.publicationId, configuration: verified.publication, editions: verified.size }],
    listings,
    available: [hash],
    records,
    facts: [
      {
        title: 'Publication',
        facts: [
          { label: 'Version', value: headHash, key: 'headHash', id: true },
          { label: 'Version number', value: String(head.revision), key: 'headRevision' },
          { label: 'Version date', value: head.createdAt, key: 'headCreatedAt', instant: true },
          { label: 'Issues', value: String(head.size), key: 'headSize' },
          { label: 'Parts received', value: String(verified.link.records.length), key: 'recordCount' },
        ],
      },
      keyHistory(head.publisherId, verified.authority.authorityHash, verified.authority.body.epoch, verified.signer.keyId),
    ],
    pack,
  };
}

/**
 * The verified link behind a URL under this package's content policy, or null for anything short of
 * `verified`. The /s/ list page runs it for each listed issue; nothing of a link reaches the page
 * unless it returns one.
 */
export async function verifiedLinkOf(url: string, options: Pick<RunOptions, 'profile' | 'now' | 'signal'>): Promise<VerifiedLink | null> {
  const inspection = await inspectLink(toTransport({ kind: 'url', url }), { profile: options.profile, now: options.now, contentPolicy: linkPolicy(), signal: options.signal });
  return inspection.status === 'verified' ? inspection.verified : null;
}
