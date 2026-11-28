// SOFTWARE-KEY FIXTURES. Format 4 links signed at test time by the protocol's test press
// (packages/protocol/test/v2/press.ts), so they follow the press when the signed commitment changes.
// They prove reader behavior, never a passkey ceremony.
import { encodeBase64Url, type AssetRecord, type Branding, type Digest, type DocumentRecord } from '@manifest/protocol';
import { encodeLinkFile, encodeLinkUrl, type EditionRecord2, type Link, type PublicationRecord2 } from '@manifest/protocol/v2';
import type { PublishedEdition } from '../../../protocol/src/v2/build';
import { recordHash2 } from '../../../protocol/src/v2/types';
import { makePress } from '../../../protocol/test/v2/press';

export type EntrySpec = {
  /** The entry's title. */
  title?: string;
  /** The entry's HTML, given the hashes of `assets` in the order given. */
  html: string | ((assets: Digest[]) => string);
  assets?: AssetRecord[];
  createdAt?: string;
  /** The entry's number: the publication has this many entries and the link carries the last. */
  sequence?: number;
  /** The publication's name, description (none unless given) and look. */
  publication?: { title?: string; description?: string; branding?: Partial<Branding> };
};

export type SignedEntry = {
  link: Link;
  url: string;
  file: Uint8Array;
  /** The entry's edition hash. */
  entry: Digest;
  publisherId: Digest;
  publication: PublicationRecord2;
};

const press = makePress();

/** A link to one entry of a publication of the press's publisher, signed by its founding key. */
export async function signEntry(spec: EntrySpec): Promise<SignedEntry> {
  const { publication: base, publisher, state } = await press;
  const publication: PublicationRecord2 = {
    ...base,
    ...(spec.publication?.title === undefined ? {} : { title: spec.publication.title }),
    description: spec.publication?.description ?? '',
    branding: { ...base.branding, ...spec.publication?.branding },
  };
  const publicationHash = await recordHash2(publication);
  const count = spec.sequence ?? 1;
  const published: PublishedEdition[] = [];
  for (let sequence = 1; sequence <= count; sequence++) {
    const last = sequence === count;
    const assets = last ? (spec.assets ?? []) : [];
    const hashes = await Promise.all(assets.map(recordHash2));
    const html = !last ? `<p>Entry ${sequence}.</p>` : typeof spec.html === 'string' ? spec.html : spec.html(hashes);
    const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html };
    const order = assets.map((asset, i) => ({ asset, hash: hashes[i]! })).sort((a, b) => Buffer.compare(Buffer.from(a.hash, 'base64url'), Buffer.from(b.hash, 'base64url')));
    const edition: EditionRecord2 = {
      v: 1,
      kind: 'edition',
      publisherId: publisher.publisherId,
      publicationId: publication.publicationId,
      sequence,
      previous: published.length === 0 ? null : await recordHash2(published.at(-1)!.edition),
      title: last ? (spec.title ?? 'One') : `Entry ${sequence}`,
      createdAt: last && spec.createdAt ? spec.createdAt : new Date(Date.UTC(2026, 10, 1) + sequence * 3_600_000).toISOString(),
      publicationHash,
      documentHash: await recordHash2(document),
      assetHashes: order.map((o) => o.hash),
      sourceHash: null,
    };
    published.push({ edition, document, assets: order.map((o) => o.asset), publication });
  }
  const link = await (await state(published, count, publication)).link(count);
  return {
    link,
    url: await encodeLinkUrl(link),
    file: await encodeLinkFile(link),
    entry: await recordHash2(published.at(-1)!.edition),
    publisherId: publisher.publisherId,
    publication,
  };
}

/** An image record of `bytes`. */
export const assetRecord = (bytes: Uint8Array, mediaType: AssetRecord['mediaType'], width: number, height: number): AssetRecord => ({
  v: 1,
  kind: 'asset',
  mediaType,
  width,
  height,
  byteLength: bytes.length,
  data: encodeBase64Url(bytes),
});

export const randomHash = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

/** A copy of `link` to change in a test; encode it again with encodeLinkUrl or encodeLinkFile. */
export const cloneLink = (link: Link) => structuredClone(link) as Link;
