// Every row of IANA's IPv4 and IPv6 special-purpose address registries through imageHostScope. A
// block that is not globally reachable must never answer public, a globally reachable one must, and
// the most specific row that holds an address decides, as in the registry. A row judged by hand is
// named in JUDGED with its reason; a registry verdict that is neither True nor False and is not
// named there fails, so a refreshed snapshot that adds one shows up here.
//
// The snapshot is the registries' CSV form, fetched 2026-11-24 from
//   https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry-1.csv
//   https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry-1.csv
// and, for the rule that IPv6 outside 2000::/3 is refused, the IPv6 address space registry:
//   https://www.iana.org/assignments/ipv6-address-space/ipv6-address-space-1.csv
// To refresh it, fetch both again, save them beside the old ones under the new date, and point
// SNAPSHOT at them.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { imageHostScope } from '../src/image-host';

const SNAPSHOT = { ipv4: 'iana/ipv4-special-2026-11-24.csv', ipv6: 'iana/ipv6-special-2026-11-24.csv' };
const ADDRESS_SPACE = 'iana/ipv6-address-space-2026-11-24.csv';

type Family = 'ipv4' | 'ipv6';
type Row = { family: Family; block: string; name: string; reachable: string; prefix: bigint; length: number };

const WIDTH: Record<Family, number> = { ipv4: 32, ipv6: 128 };

/** One CSV line into cells, with quotes and doubled quotes. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') out.push(cell), (cell = '');
    else cell += c;
  }
  return [...out, cell];
}

const stripNote = (text: string) => text.replace(/\s*\[\d+\]/g, '').trim();

function bitsOf(family: Family, address: string): bigint {
  if (family === 'ipv4') return address.split('.').reduce((bits, part) => (bits << 8n) | BigInt(part), 0n);
  const [head, tail = ''] = address.split('::');
  const groups = (part: string) => (part === '' ? [] : part.split(':').map((group) => BigInt(parseInt(group, 16))));
  const h = groups(head!);
  const t = address.includes('::') ? groups(tail) : [];
  return [...h, ...new Array<bigint>(8 - h.length - t.length).fill(0n), ...t].reduce((bits, group) => (bits << 16n) | group, 0n);
}

function urlOf(family: Family, bits: bigint): string {
  if (family === 'ipv4') return `https://${[24n, 16n, 8n, 0n].map((shift) => (bits >> shift) & 0xffn).join('.')}/`;
  return `https://[${[...Array(8).keys()].map((i) => ((bits >> BigInt(112 - 16 * i)) & 0xffffn).toString(16)).join(':')}]/`;
}

function rows(family: Family): Row[] {
  const lines = readFileSync(new URL(SNAPSHOT[family], import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean);
  const header = cells(lines[0]!);
  const at = (name: string) => header.indexOf(name);
  return lines.slice(1).flatMap((line) => {
    const row = cells(line);
    return stripNote(row[at('Address Block')]!)
      .split(/,\s*/)
      .map((block) => {
        const [address, length] = block.split('/');
        const width = WIDTH[family];
        return { family, block, name: row[at('Name')]!, reachable: stripNote(row[at('Globally Reachable')]!), prefix: bitsOf(family, address!) >> BigInt(width - Number(length)), length: Number(length) };
      });
  });
}

const holds = (row: Row, bits: bigint) => bits >> BigInt(WIDTH[row.family] - row.length) === row.prefix;
const first = (row: Row) => row.prefix << BigInt(WIDTH[row.family] - row.length);
const last = (row: Row) => first(row) | ((1n << BigInt(WIDTH[row.family] - row.length)) - 1n);

/** How a row is judged: by its column, refused by hand, or by the IPv4 address it carries at a bit offset. */
type Judgement = { refused: boolean } | { carriesIpv4At: number };

/** Rows not judged by their "Globally Reachable" column alone, each with the reason. */
const JUDGED: Record<string, { judgement: Judgement; reason: string }> = {
  '192.88.99.0/24': { judgement: { refused: true }, reason: 'deprecated 6to4 relay anycast; the column is blank' },
  '2001:10::/28': { judgement: { refused: true }, reason: 'deprecated ORCHID; the column is blank and the block sits in 2001::/23, which is not reachable' },
  '2001::/32': { judgement: { refused: true }, reason: 'Teredo, N/A: a tunnel to a client behind a NAT, inside 2001::/23' },
  '2002::/16': { judgement: { carriesIpv4At: 16 }, reason: '6to4, N/A: routed to the IPv4 address it holds' },
  '::ffff:0:0/96': { judgement: { carriesIpv4At: 96 }, reason: 'IPv4-mapped: the browser connects to the IPv4 address it holds' },
  '64:ff9b::/96': { judgement: { carriesIpv4At: 96 }, reason: 'NAT64 well-known prefix: translated to the IPv4 address it holds' },
  '192.0.0.9/32': { judgement: { refused: true }, reason: 'PCP anycast: the nearest server answers, usually the reader\'s router' },
  '192.0.0.10/32': { judgement: { refused: true }, reason: 'TURN anycast: the nearest server answers, run by the reader\'s network' },
  '2001:1::1/128': { judgement: { refused: true }, reason: 'PCP anycast, as 192.0.0.9' },
  '2001:1::2/128': { judgement: { refused: true }, reason: 'TURN anycast, as 192.0.0.10' },
  '2001:1::3/128': { judgement: { refused: true }, reason: 'DNS-SD registration anycast: answered on the local network' },
};

function judgementOf(row: Row): Judgement {
  const judged = JUDGED[row.block];
  if (judged) return judged.judgement;
  if (row.reachable === 'True') return { refused: false };
  if (row.reachable === 'False') return { refused: true };
  throw new Error(`${row.block} (${row.name}) has the verdict "${row.reachable}"; judge it in JUDGED`);
}

const answer = (url: string) => {
  const result = imageHostScope(url);
  return result.scope === 'private' ? result.kind : result.scope;
};

for (const family of ['ipv4', 'ipv6'] as const) {
  const registry = rows(family);
  /** The most specific registry row that holds `bits`. */
  const decides = (bits: bigint) => registry.filter((row) => holds(row, bits)).sort((a, b) => b.length - a.length)[0]!;

  describe(`the IANA ${family} special-purpose registry, fetched 2026-11-24`, () => {
    test('the snapshot is read', () => expect(registry.length).toBeGreaterThan(20));

    for (const row of registry) {
      test(`${row.block} ${row.name} (${row.reachable || 'blank'})`, () => {
        const wrong: string[] = [];
        const middle = first(row) + (last(row) - first(row)) / 2n;
        for (const bits of [first(row), middle, last(row)]) {
          // A more specific row holds this address: that row decides it, in its own test.
          if (decides(bits) !== row) continue;
          const url = urlOf(family, bits);
          const judgement = judgementOf(row);
          if ('carriesIpv4At' in judgement) {
            const ipv4 = urlOf('ipv4', (bits >> BigInt(96 - judgement.carriesIpv4At)) & 0xffffffffn);
            if (answer(url) !== answer(ipv4)) wrong.push(`${url} answers ${answer(url)}, the IPv4 it carries (${ipv4}) ${answer(ipv4)}`);
          } else if (judgement.refused !== (answer(url) !== 'public')) wrong.push(`${url} answers ${answer(url)}`);
        }
        expect(wrong).toEqual([]);
      });
    }
  });
}

describe('the IANA IPv6 address space, fetched 2026-11-24', () => {
  // Its notes run over several lines, so only the lines that start with a prefix are rows.
  const space = readFileSync(new URL(ADDRESS_SPACE, import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => /^[0-9a-f:]+\/\d+,/.test(line))
    .map((line) => cells(line));
  const special = rows('ipv6');

  test('only Global Unicast answers public, outside the special-purpose blocks', () => {
    expect(space.length).toBeGreaterThan(15);
    const wrong: string[] = [];
    for (const [block, allocation] of space) {
      const [address, length] = block!.split('/');
      const start = bitsOf('ipv6', address!);
      const middle = start | (1n << BigInt(127 - Number(length)));
      // An address inside a special-purpose block is judged by that registry, above.
      if (special.some((row) => holds(row, middle))) continue;
      const url = urlOf('ipv6', middle);
      if ((allocation === 'Global Unicast') !== (answer(url) === 'public')) wrong.push(`${block} ${allocation}: ${url} answers ${answer(url)}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('rows judged by hand', () => {
  test('each is still in the snapshot', () => {
    const blocks = new Set([...rows('ipv4'), ...rows('ipv6')].map((row) => row.block));
    expect(Object.keys(JUDGED).filter((block) => !blocks.has(block))).toEqual([]);
  });

  test('a block that carries an IPv4 address answers for a public and a private one', () => {
    for (const [block, { judgement }] of Object.entries(JUDGED)) {
      if (!('carriesIpv4At' in judgement)) continue;
      const base = bitsOf('ipv6', block.split('/')[0]!);
      const carrying = (ipv4: string) => urlOf('ipv6', base | (bitsOf('ipv4', ipv4) << BigInt(96 - judgement.carriesIpv4At)));
      expect([block, answer(carrying('8.8.8.8')), answer(carrying('10.0.0.1')), answer(carrying('127.0.0.1'))]).toEqual([block, 'public', 'private', 'loopback']);
    }
  });
});
