/**
 * RSS 2.0 from one verified version 2 link or file (DESIGN MP2-089). A feed is a snapshot of
 * exactly what that link carries: one item, the link's edition, under the channel text of the
 * head's PublicationRecord2. It reads no store, asks no server and never updates itself; a publisher hosts the exported file and exports again when
 * there is something new.
 *
 * The input is an inspection, not bytes. feedFromLink accepts only the inspection that passed the
 * reader's content policy; a link whose content failed it, or that was never checked, is refused.
 * buildFeed runs the inspection for a caller that holds only the link or file.
 */
import { validateInertHtml } from '@manifest/content/reader';
import { encodeBase64Url, ORIGINS, readerUrl, sha256, type Digest, type ErrorCode, type VerifierProfile } from '@manifest/protocol';
import { encodeLinkUrl, inspectLink, type LinkContentPolicy, type LinkInspection, type LinkTransport, type ReadableEdition, type UncheckedLinkInspection, type VerifiedLink } from '@manifest/protocol/v2';
import { excerpt } from './excerpt';
import { element, serialize, unrepresentable, UnrepresentableText, type XmlElement } from './xml';

export const RSS_MEDIA_TYPE = 'application/rss+xml';

/** The namespace of the provenance elements: publisher, publication and head ids, and the signed size. */
export const MANIFEST_NAMESPACE = 'https://manifest.page/schemas/v2/rss';

/**
 * - unavailable: the edition's document no longer validates as inert HTML, so no excerpt can be made.
 * - unrepresentable-text: its title or excerpt has a character XML 1.0 cannot carry.
 */
export type OmissionReason = 'unavailable' | 'unrepresentable-text';
export type Omission = { editionHash: Digest; sequence: number; reason: OmissionReason };

export type Feed = {
  ok: true;
  xml: string;
  bytes: Uint8Array<ArrayBuffer>;
  mediaType: typeof RSS_MEDIA_TYPE;
  byteLength: number;
  /** Base64url SHA-256 of `bytes`. */
  digest: string;
  publisherId: Digest;
  publicationId: Digest;
  /** The signed head the snapshot was taken at. */
  headHash: Digest;
  /** The head's signed edition count. The feed holds only the editions this link carried. */
  size: number;
  /** The channel title. */
  title: string;
  /** The address the channel and every item open. */
  link: string;
  /** Edition record hashes with an item, newest first. */
  included: Digest[];
  omitted: Omission[];
};

export type FeedFailureCode =
  /** The link was rejected before or while it was verified. */
  | 'VERIFICATION_FAILED'
  /** Signed and well formed, but a document or asset failed the content policy. */
  | 'CONTENT_REJECTED'
  /** The inspection ran without a content policy, so nothing in it may be put in a feed. */
  | 'CONTENT_UNCHECKED'
  /** The channel's own title or description has a character XML 1.0 cannot carry. */
  | 'UNREPRESENTABLE_TEXT'
  /** The link's own entry is past its expiresAt (MP2-156): no feed item, so no feed, for an expired entry. */
  | 'EXPIRED';

export type FeedFailure = { ok: false; code: FeedFailureCode; message: string; protocolCode: ErrorCode | null };

export type FeedResult = Feed | FeedFailure;

export type FeedOptions = {
  /** The reader origin this link opens on. Defaults to the production reader. */
  readerOrigin?: string;
  /**
   * The address the channel and each item open. Default: the link's own URL, or the reader's
   * /read page when a file is too large for a URL. Each item repeats it, so a publisher with a long
   * history sets a shorter address of their own.
   */
  link?: string;
};

const failure = (code: FeedFailureCode, message: string, protocolCode: ErrorCode | null = null): FeedFailure => ({ ok: false, code, message, protocolCode });

const rfc822 = (timestamp: string) => new Date(timestamp).toUTCString();

const htmlText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Item = { hash: Digest; sequence: number; element: XmlElement };

function itemOf(edition: ReadableEdition, link: string): Item | Omission {
  const { hash, sequence } = edition;
  const { title, createdAt } = edition.edition;
  // The content policy passed this document; fail closed if it would not pass again.
  const validated = validateInertHtml(edition.document.html);
  if (!validated.ok) return { editionHash: hash, sequence, reason: 'unavailable' };
  const text = excerpt(validated.nodes, title);
  if (unrepresentable(title) !== null || unrepresentable(text) !== null) return { editionHash: hash, sequence, reason: 'unrepresentable-text' };
  return {
    hash,
    sequence,
    element: element('item', [
      element('title', title),
      element('link', link),
      element('guid', hash, { isPermaLink: 'false' }),
      element('pubDate', rfc822(createdAt)),
      // RSS 2.0 lets readers treat description as entity-encoded HTML, so the plain text is
      // written as an HTML text fragment: author text that looks like a tag stays text.
      ...(text ? [element('description', htmlText(text))] : []),
    ]),
  };
}

/** The link the feed points at. A file becomes a URL when it fits one. */
async function linkOf(verified: VerifiedLink, readerOrigin: string, given: string | undefined, url: string | null): Promise<string> {
  if (given !== undefined) return given;
  if (url !== null) return url;
  try {
    return await encodeLinkUrl(verified.link, readerOrigin);
  } catch {
    return readerUrl(readerOrigin);
  }
}

/** The feed of an inspection. `url` is the link's address when it was opened as one. */
export async function feedFromLink(inspection: LinkInspection | UncheckedLinkInspection, options: FeedOptions & { url?: string | null } = {}): Promise<FeedResult> {
  if (inspection.status === 'rejected') return failure('VERIFICATION_FAILED', inspection.error.message, inspection.error.code);
  if (inspection.status === 'expired') return failure('EXPIRED', `the issue expired on ${inspection.expiresAt}`);
  if (inspection.status === 'content-rejected') return failure('CONTENT_REJECTED', inspection.error.message, inspection.error.code);
  if (inspection.status !== 'verified') return failure('CONTENT_UNCHECKED', 'the link was not checked against the content policy');

  const { verified } = inspection;
  const readerOrigin = options.readerOrigin ?? ORIGINS.reader;
  const { publication, head, headHash } = verified;
  const link = await linkOf(verified, readerOrigin, options.link, options.url ?? null);

  const included: Digest[] = [];
  const omitted: Omission[] = [];
  const items: XmlElement[] = [];
  const item = itemOf(verified.entry, link);
  if ('reason' in item) {
    omitted.push(item);
  } else {
    included.push(item.hash);
    items.push(item.element);
  }

  let xml: string;
  try {
    xml = serialize(
      element(
        'rss',
        [
          element('channel', [
            element('title', publication.title),
            element('link', link),
            element('description', publication.description),
            element('generator', 'manifest.page'),
            element('docs', 'https://www.rssboard.org/rss-specification'),
            element('lastBuildDate', rfc822(head.createdAt)),
            element('manifest:publisher', head.publisherId),
            element('manifest:publication', head.publicationId),
            element('manifest:head', headHash),
            element('manifest:size', String(verified.size)),
            ...items,
          ]),
        ],
        { version: '2.0', 'xmlns:manifest': MANIFEST_NAMESPACE },
      ),
    );
  } catch (error) {
    if (error instanceof UnrepresentableText) return failure('UNREPRESENTABLE_TEXT', `the publication title or description: ${error.message}`);
    throw error;
  }
  const bytes = new TextEncoder().encode(xml);
  return {
    ok: true,
    xml,
    bytes,
    mediaType: RSS_MEDIA_TYPE,
    byteLength: bytes.length,
    digest: encodeBase64Url(await sha256(bytes)),
    publisherId: head.publisherId,
    publicationId: head.publicationId,
    headHash: headHash,
    size: verified.size,
    title: publication.title,
    link,
    included,
    omitted,
  };
}

export type BuildOptions = FeedOptions & {
  profile: VerifierProfile;
  /** The caller's clock, epoch milliseconds. The feed renderer reads none; an entry past its expiresAt is refused as EXPIRED. */
  now: number;
  /** The reader's own policy, so a feed admits only what the reader would show. */
  contentPolicy: LinkContentPolicy;
  signal?: AbortSignal;
  processingMilliseconds?: number;
};

/** Verifies a version 2 link or `.manifest` file under the content policy and writes its feed. */
export async function buildFeed(source: Extract<LinkTransport, { form: 'url' | 'file' }>, options: BuildOptions): Promise<FeedResult> {
  const { profile, now, contentPolicy, signal, processingMilliseconds, ...feedOptions } = options;
  const inspection = await inspectLink(source, { profile, now, contentPolicy, readerOrigin: feedOptions.readerOrigin, signal, processingMilliseconds });
  return feedFromLink(inspection, { ...feedOptions, url: source.form === 'url' ? source.url : null });
}
