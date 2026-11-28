/**
 * Version interaction (DESIGN.md section 11). The version marker is visible before inflating
 * (MP2-001), so a reader can route a link by its text alone. Decoding stays strict either way:
 * inspectLink refuses a version 1 link as UNSUPPORTED_VERSION (MP2-002), and version 1's
 * inspectBundle refuses a version 2 link as INVALID_TRANSPORT, unchanged.
 */
import { readerUrl } from '../codec';
import { draftUrl } from '../draft';
import { ORIGINS } from '../limits';

/**
 * What a share URL is, from its prefix and fragment parameter names only. Nothing is decoded or
 * checked: route by this, then decode with the matching strict decoder.
 */
export type ShareFormat =
  /** `/read#v=2&p=`: inspectLink. */
  | { format: 'link'; version: 2 }
  /** `/read#v=N&…` with N other than 2: a newer or unknown format; inspectLink says UNSUPPORTED_VERSION. */
  | { format: 'link'; version: number }
  /** `/read#p=…` with no `v`: a version 1 bundle link (MP2-002). */
  | { format: 'bundle'; version: 1 }
  /** `/draft#d=…`: an unsigned draft (MP2-004), decoded by decodeDraftShare. */
  | { format: 'draft' }
  | { format: 'unknown' };

export function shareFormat(url: string, readerOrigin: string = ORIGINS.reader): ShareFormat {
  const read = `${readerUrl(readerOrigin)}#`;
  if (url.startsWith(`${draftUrl(readerOrigin)}#d=`)) return { format: 'draft' };
  if (!url.startsWith(read)) return { format: 'unknown' };
  const names = url
    .slice(read.length)
    .split('&')
    .map((part) => part.split('=')[0]);
  const version = /^v=([1-9][0-9]{0,8})(?:&|$)/.exec(url.slice(read.length));
  if (version) return { format: 'link', version: Number(version[1]) };
  if (names.includes('p') && !names.includes('v')) return { format: 'bundle', version: 1 };
  return { format: 'unknown' };
}
