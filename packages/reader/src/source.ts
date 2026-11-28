/**
 * What the host hands the reader, and the link forms the reader builds from it. The fragment is
 * only ever read from the value given here; nothing in this package touches location or history.
 *
 * A verified session gives its entry back as the bytes it arrived as: the pack is the same bytes as
 * a file and, Base64url-encoded, as the link's `p`.
 */
import { decodeBase64Url, ProtocolError, READER_URL, readerUrl, type Digest, type Transport } from '@manifest/protocol';
import type { Opened } from './opened';

export type ReaderSource =
  /** A share link. The reader page's own origin does not matter: only the fragment is read. */
  | { kind: 'url'; url: string }
  /** The bytes of a .manifest file. */
  | { kind: 'file'; bytes: Uint8Array; name?: string };

/**
 * Accepts a full share link on any host, a bare `#v=2&p=…` fragment, or the same without `#`, and
 * rewrites it to the canonical reader URL so the protocol parser sees one framing.
 * Everything after the first `#` is kept byte for byte.
 */
export function toTransport(source: ReaderSource): Transport {
  if (source.kind === 'file') return { form: 'file', bytes: source.bytes };
  const text = source.url.trim();
  const hash = text.indexOf('#');
  const fragment = hash >= 0 ? text.slice(hash + 1) : /^[pev]=/.test(text) ? text : null;
  return { form: 'url', url: fragment === null ? text : `${READER_URL}#${fragment}` };
}

/** The `p` parameter of a URL source, which copy-link reuses so the signed bytes stay identical. */
export function payloadOf(source: ReaderSource): string | null {
  if (source.kind !== 'url') return null;
  const transport = toTransport(source);
  if (transport.form !== 'url') return null;
  const fragment = transport.url.slice(transport.url.indexOf('#') + 1);
  return fragment.split('&').find((part) => part.startsWith('p='))?.slice(2) ?? null;
}

/** What a session needs to give its edition back. */
export type Shared = { source: ReaderSource; payload: string | null; opened: Opened };

/** The reader link of a listed edition: the link's own entry, or null when it has no link form (a file too large for one, or another entry). */
export function editionHref(shared: Shared, edition: Digest, readerOrigin?: string): string | null {
  const { pack, selected } = shared.opened;
  return edition === selected && pack !== null ? `${readerUrl(readerOrigin)}#v=2&p=${pack}` : null;
}

/** A share link for the entry: the pack it arrived as. SIZE_LIMIT when it does not fit a link. */
export async function shareLink(shared: Shared, readerOrigin?: string): Promise<string> {
  const { pack } = shared.opened;
  if (pack === null) throw new ProtocolError('SIZE_LIMIT', 'this edition is too large for a link', { resolution: 'export-as-file' });
  return `${readerUrl(readerOrigin)}#v=2&p=${pack}`;
}

/** The bytes to export: the received file unchanged, or the pack the link carries. */
export async function fileBytes(shared: Shared): Promise<Uint8Array> {
  if (shared.source.kind === 'file') return shared.source.bytes;
  return decodeBase64Url(shared.payload ?? shared.opened.pack ?? '');
}

/** The /print page on the reader's own origin, with the same fragment as the edition's reader link. */
export const printHref = (link: string) => `/print${link.slice(link.indexOf('#'))}`;
