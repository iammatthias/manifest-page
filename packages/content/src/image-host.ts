/**
 * Where an image address points, judged from the address as written: a host on the public
 * internet, or one on the reader's own machine or network, or an address no public host has. A
 * page of staging or production never requests the second or third kind, so a public link cannot
 * make a reader's browser ask something on the reader's own network. This is a rule of the page
 * that loads the image, by its environment; it is not part of the format, and a link verifies the
 * same wherever it opens.
 *
 * The host is read from the platform's URL parser, which lowercases names and writes every IPv4
 * spelling (decimal, octal, hex, short) as four decimal numbers and every IPv6 one as compressed
 * hex, so each spelling of one address gets one answer.
 *
 * The address tables follow the IANA IPv4 and IPv6 special-purpose address registries: a block
 * whose "Globally Reachable" column is not True is refused, and the most specific block that holds
 * an address decides. `packages/content/test/iana/` keeps the snapshot those registries were read
 * from, and a test runs every row of it through this function. Rows judged by hand say so.
 *
 * A name is public only when its last label is a top-level domain of the root zone (`root-zone.ts`,
 * IANA's list). Nothing on the public internet answers any other name, so only a resolver on the
 * reader's machine or network can: `localhost`, `.local`, `.test`, `.alt`, `.internal`, `.lan`,
 * `.home`, `.corp`, `.mail` and every name like them, listed anywhere or not. A top-level domain
 * delegated after the list was made is refused until the list is refreshed; that is the price of
 * not keeping a list of private names, which is never complete.
 *
 * NOT CAUGHT: a public name that resolves to a private address. Nothing here resolves a name, a
 * page cannot see the address its browser connects to, and the answer can change between two
 * requests. Only the browser or the network can refuse that.
 */

import { ROOT_ZONE } from './root-zone';

export type PrivateHostKind =
  /** 127.0.0.0/8 and ::1. */
  | 'loopback'
  /** 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 and fc00::/7. */
  | 'private'
  /** 169.254.0.0/16 and fe80::/10. */
  | 'link-local'
  /** 100.64.0.0/10, the space carriers share behind their NAT. */
  | 'shared'
  /** 0.0.0.0/8 and ::, which many systems deliver to themselves. */
  | 'this-host'
  /** 224.0.0.0/4 and ff00::/8. */
  | 'multicast'
  /** Any other block that is not globally reachable: documentation, benchmarking, protocol assignments, future use, and IPv6 outside 2000::/3. */
  | 'reserved'
  /** A name whose last label is not a top-level domain of the root zone, or is `arpa`. Only a local resolver answers it. */
  | 'local-name'
  /** A top-level domain alone, which a resolver completes with the local search suffixes. */
  | 'single-label';

export type ImageHostScope = { scope: 'public' } | { scope: 'private'; kind: PrivateHostKind } | { scope: 'unreadable' };

/**
 * `.arpa` is in the root zone and holds no web host: it is the address and routing parameter area.
 * Its special-use names (`home.arpa`, `service.arpa`, `resolver.arpa`, the private reverse zones)
 * are answered on the reader's own network, so all of it is refused.
 *
 * Not refused: `example.com`, `example.net` and `example.org`. RFC 6761 6.5 reserves them, but they
 * are delegated and resolve on the public internet to IANA's servers, so a request to them reaches
 * nothing on a reader's network. The tests use them as public hosts.
 */
const INFRASTRUCTURE = 'arpa';

/** What a block answers: public, or a kind of private host. */
type Verdict = 'public' | PrivateHostKind;
/** An IPv6 block may instead hand the answer to the IPv4 address it holds at this bit offset. */
type V6Verdict = Verdict | { ipv4At: number };

/**
 * IPv4 blocks. 0.0.0.0/0 is public; every other row is one of IANA's special-purpose blocks, or
 * multicast, which that registry leaves to its own.
 */
const IPV4_BLOCKS: ReadonlyArray<readonly [block: string, verdict: Verdict, reason: string]> = [
  ['0.0.0.0/0', 'public', 'unicast space'],
  ['0.0.0.0/8', 'this-host', 'RFC 791: this network'],
  ['10.0.0.0/8', 'private', 'RFC 1918'],
  ['100.64.0.0/10', 'shared', 'RFC 6598: carrier NAT'],
  ['127.0.0.0/8', 'loopback', 'RFC 1122'],
  ['169.254.0.0/16', 'link-local', 'RFC 3927'],
  ['172.16.0.0/12', 'private', 'RFC 1918'],
  // The registry marks 192.0.0.9 (PCP anycast) and 192.0.0.10 (TURN anycast) globally reachable.
  // Judged by hand: the nearest server answers a service anycast, and that is usually the reader's
  // own router or network, and no image is served there.
  ['192.0.0.0/24', 'reserved', 'RFC 6890: IETF protocol assignments'],
  ['192.0.2.0/24', 'reserved', 'RFC 5737: documentation'],
  // Blank in the registry since it was deprecated. Judged by hand: no host serves on it.
  ['192.88.99.0/24', 'reserved', 'RFC 7526: deprecated 6to4 relay anycast'],
  ['192.168.0.0/16', 'private', 'RFC 1918'],
  ['198.18.0.0/15', 'reserved', 'RFC 2544: benchmarking; also the fake addresses of proxy tunnels on the machine'],
  ['198.51.100.0/24', 'reserved', 'RFC 5737: documentation'],
  ['203.0.113.0/24', 'reserved', 'RFC 5737: documentation'],
  ['224.0.0.0/4', 'multicast', 'RFC 5771: multicast, not in the special-purpose registry'],
  ['240.0.0.0/4', 'reserved', 'RFC 1112: future use, and 255.255.255.255, limited broadcast'],
];

/**
 * IPv6 blocks. Only 2000::/3 is global unicast (IANA IPv6 address space); everything else is
 * reserved by the IETF unless a row here says otherwise. A block that carries an IPv4 address is
 * judged by that address.
 */
const IPV6_BLOCKS: ReadonlyArray<readonly [block: string, verdict: V6Verdict, reason: string]> = [
  ['::/0', 'reserved', 'reserved by the IETF outside 2000::/3'],
  ['2000::/3', 'public', 'global unicast'],
  ['::/128', 'this-host', 'RFC 4291: unspecified'],
  ['::1/128', 'loopback', 'RFC 4291'],
  ['::/96', { ipv4At: 96 }, 'RFC 4291: IPv4-compatible, deprecated'],
  // The registry marks the block not globally reachable, since a mapped address never travels as
  // IPv6. Judged by hand: a browser connects to the IPv4 address it holds, so that address decides.
  ['::ffff:0:0/96', { ipv4At: 96 }, 'RFC 4291: IPv4-mapped'],
  ['::ffff:0:0:0/96', 'reserved', 'RFC 2765: IPv4-translated, obsolete; not in the registry'],
  ['64:ff9b::/96', { ipv4At: 96 }, 'RFC 6052: NAT64 well-known prefix'],
  ['64:ff9b:1::/48', 'reserved', 'RFC 8215: NAT64 for local use'],
  ['100::/64', 'reserved', 'RFC 6666: discard only'],
  ['2001::/23', 'reserved', 'RFC 2928: IETF protocol assignments'],
  // The registry gives Teredo N/A. Judged by hand: it is a tunnel to a client behind a NAT, not a
  // host that serves; the block it sits in is refused, so it stays refused.
  ['2001::/32', 'reserved', 'RFC 4380: Teredo'],
  // Globally reachable rows inside 2001::/23. The three service anycasts at 2001:1::1 to ::3 (PCP,
  // TURN, DNS-SD registration) are left refused by hand, as 192.0.0.9 and .10 are.
  ['2001:3::/32', 'public', 'RFC 7450: AMT'],
  ['2001:4:112::/48', 'public', 'RFC 7535: AS112'],
  ['2001:20::/28', 'public', 'RFC 7343: ORCHIDv2'],
  ['2001:30::/28', 'public', 'RFC 9374: drone remote ID tags'],
  ['2001:db8::/32', 'reserved', 'RFC 3849: documentation'],
  // The registry gives 6to4 N/A. Judged by hand: it is routed to the IPv4 address in bits 16 to
  // 47, so that address decides; 6to4 of 10.0.0.1 is private.
  ['2002::/16', { ipv4At: 16 }, 'RFC 3056: 6to4'],
  ['3fff::/20', 'reserved', 'RFC 9637: documentation'],
  ['5f00::/16', 'reserved', 'RFC 9602: segment routing'],
  ['fc00::/7', 'private', 'RFC 4193: unique local'],
  ['fe80::/10', 'link-local', 'RFC 4291'],
  ['fec0::/10', 'reserved', 'RFC 3879: site-local, deprecated; browsers treat it as local'],
  ['ff00::/8', 'multicast', 'RFC 4291: multicast, not in the special-purpose registry'],
];

type Block<V> = { prefix: bigint; length: number; verdict: V };

function ipv4Bits(dotted: string): bigint | null {
  const parts = dotted.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.reduce((bits, part) => (bits << 8n) | BigInt(part), 0n);
}

/** The 128 bits of a serialized IPv6 address (no brackets), or null. */
function ipv6Bits(address: string): bigint | null {
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':').map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN)));
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...new Array<number>(Math.max(0, missing)).fill(0), ...tail];
  return groups.some(Number.isNaN) ? null : groups.reduce((bits, group) => (bits << 16n) | BigInt(group), 0n);
}

function blocks<V>(rows: ReadonlyArray<readonly [string, V, string]>, width: number, parse: (address: string) => bigint | null): Block<V>[] {
  return rows.map(([block, verdict]) => {
    const [address, length] = block.split('/');
    const prefix = parse(address!);
    if (prefix === null) throw new Error(`image-host: bad block ${block}`);
    return { prefix: prefix >> BigInt(width - Number(length)), length: Number(length), verdict };
  });
}

const V4 = blocks(IPV4_BLOCKS, 32, ipv4Bits);
const V6 = blocks(IPV6_BLOCKS, 128, ipv6Bits);

/** The verdict of the most specific block holding `bits`. Each table has a /0 row, so one always holds it. */
function verdictOf<V>(table: Block<V>[], width: number, bits: bigint): V {
  let best: Block<V> | undefined;
  for (const block of table) if ((bits >> BigInt(width - block.length)) === block.prefix && (!best || block.length > best.length)) best = block;
  return best!.verdict;
}

const scopeOf = (verdict: Verdict): ImageHostScope => (verdict === 'public' ? { scope: 'public' } : { scope: 'private', kind: verdict });

function ipv4Scope(bits: bigint): ImageHostScope {
  return scopeOf(verdictOf(V4, 32, bits));
}

function ipv6Scope(bits: bigint): ImageHostScope {
  const verdict = verdictOf(V6, 128, bits);
  if (typeof verdict === 'object') return ipv4Scope((bits >> BigInt(96 - verdict.ipv4At)) & 0xffffffffn);
  return scopeOf(verdict);
}

/** Where the host of `url` points, from the address as written. An address that does not parse is `unreadable`. */
export function imageHostScope(url: string): ImageHostScope {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return { scope: 'unreadable' };
  }
  if (hostname.startsWith('[')) {
    const bits = hostname.endsWith(']') ? ipv6Bits(hostname.slice(1, -1)) : null;
    return bits === null ? { scope: 'unreadable' } : ipv6Scope(bits);
  }
  const name = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
  if (name === '') return { scope: 'unreadable' };
  const labels = name.split('.');
  if (labels.length === 4 && labels.every((label) => /^\d{1,3}$/.test(label))) {
    const bits = ipv4Bits(name);
    return bits === null ? { scope: 'unreadable' } : ipv4Scope(bits);
  }
  const top = labels.at(-1)!;
  if (!ROOT_ZONE.has(top) || top === INFRASTRUCTURE) return { scope: 'private', kind: 'local-name' };
  if (labels.length === 1) return { scope: 'private', kind: 'single-label' };
  return { scope: 'public' };
}

/**
 * How a page says which hosts its images may come from: a `<meta>` of this name written by the
 * server from its environment. Only the local profile writes it, with the content `any`. A page
 * without it, or with any other content, refuses private hosts.
 */
export const IMAGE_HOSTS_META = 'manifest-image-hosts';
export const ANY_IMAGE_HOST = 'any';

/** Whether a page whose marker reads `marker` may request the image at `url`. An unreadable address is never requested. */
export function mayRequestImage(url: string, marker: string | null | undefined): boolean {
  const { scope } = imageHostScope(url);
  return scope === 'public' || (scope === 'private' && marker === ANY_IMAGE_HOST);
}
