/**
 * What a verified link or file holds, as plain data: the verification path (verify-link.ts) ends in
 * this shape, and the page, the renderer and the print page read only this. The shape is
 * structured-clonable so it crosses the Worker boundary as it is.
 */
import type { AssetRecord, ContentRecord, Digest, DocumentRecord, EditionRecord, PublicationRecord, SourceRecord } from '@manifest/protocol';
import type { EditionRecord2, PublicationRecord2 } from '@manifest/protocol/v2';

/** A publication's configuration: its name, description and look. */
export type Configuration = PublicationRecord2;

/** A record a link carries: its edition, document, images and source, and the publication record. */
export type HeldRecord = Exclude<ContentRecord, PublicationRecord> | PublicationRecord2;

/** One edition the signed structure names: its place, title and date. */
export type Listing = { hash: Digest; publicationId: Digest; sequence: number; title: string; createdAt: string };

/** A publication the signed structure lists. */
export type PublicationEntry = {
  publicationId: Digest;
  /** Its current configuration (the masthead and index name), when that record arrived. */
  configuration: Configuration | null;
  /** How many editions it has, as signed: the catalog's listing, or the head's size. */
  editions: number;
};

/** One reported fact for Details: a plain label, its value, and the protocol's name for it in the copied JSON. */
export type Fact = { label: string; value: string; key: string; id?: boolean; /** A protocol timestamp, shown as its UTC instant. */ instant?: boolean };
export type FactGroup = { title: string; facts: Fact[] };

export type Opened = {
  publisherId: Digest;
  /** The signed state every other fact hangs from: the author head. */
  stateHash: Digest;
  /** The entry the link carries and opens. */
  selected: Digest;
  publications: PublicationEntry[];
  /** Every edition the signed structure names, by hash. Editions it only counts are not here. */
  listings: ReadonlyMap<Digest, Listing>;
  /** Editions whose every record arrived and passed every check, so they can be shown. */
  available: readonly Digest[];
  /** The records the check accepted. */
  records: ReadonlyMap<Digest, HeldRecord>;
  /** Details' groups after "This edition", in the protocol's own terms. */
  facts: FactGroup[];
  /**
   * The pack as a link's `p`: the file bytes and the link's `p` are the same bytes, so Copy link and
   * Download file need no encoder. Null when they do not fit a link.
   */
  pack: string | null;
};

/** An edition with every record it needs, as the check accepted them. */
export type HeldEdition = { edition: EditionRecord; publication: Configuration; document: DocumentRecord; assets: AssetRecord[]; source: SourceRecord | null };

/** The records an available edition needs, or undefined when it is not available here. */
export function heldEdition(opened: Opened, hash: Digest): HeldEdition | undefined {
  if (!opened.available.includes(hash)) return undefined;
  const edition = opened.records.get(hash);
  if (edition?.kind !== 'edition') return undefined;
  const document = opened.records.get(edition.documentHash);
  const publication = opened.records.get(edition.publicationHash);
  if (document?.kind !== 'document' || publication?.kind !== 'publication') return undefined;
  const assets = edition.assetHashes.map((h) => opened.records.get(h)).filter((r): r is AssetRecord => r?.kind === 'asset');
  if (assets.length !== edition.assetHashes.length) return undefined;
  const source = edition.sourceHash === null ? undefined : opened.records.get(edition.sourceHash);
  return { edition, publication, document, assets, source: source?.kind === 'source' ? source : null };
}

export const publicationEntry = (opened: Opened, publicationId: Digest) => opened.publications.find((p) => p.publicationId === publicationId);

/** The time an edition's record says it expires, or null when it never does. */
export const expiresAtOf = (record: EditionRecord | undefined): string | null => (record as EditionRecord2 | undefined)?.expiresAt ?? null;

/** The key history group. */
export const keyHistory = (publisherId: Digest, authorityHash: Digest, epoch: number, keyId: Digest): FactGroup => ({
  title: 'Keys',
  facts: [
    { label: 'Publisher fingerprint', value: publisherId, key: 'publisherId', id: true },
    { label: 'Key list', value: authorityHash, key: 'authorityHash', id: true },
    { label: 'Key list number', value: String(epoch), key: 'authorityEpoch' },
    { label: 'Signing key', value: keyId, key: 'keyId', id: true },
  ],
});

