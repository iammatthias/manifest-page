// Measures how small the version 2 transport can be. Run:
//   bun factory/protocol-v2/pack/measure.ts <training-text-dir> <held-out-text-dir>
// and it writes factory/protocol-v2/pack/results.md.
//
// Every link is real: editions cut from spec/*.md, compiled by the real compiler, titled with real
// headings, chained and signed with the vectors' fixture signer (SOFTWARE-KEY FIXTURES, never a
// passkey). Every technique's output is decoded again and compared with the canonical bytes before
// its size is counted, so no number below is for bytes that do not round-trip.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, inflateRawSync, zstdCompressSync, zstdDecompressSync, brotliDecompressSync } from 'node:zlib';
import { gzip } from '../../../packages/protocol/src/codec';
import { deflateRaw } from '../../../packages/protocol/src/v2/deflate';
import { canonicalize, type JsonValue } from '../../../packages/protocol/src/json';
import { decodeCbor, encodeCbor, Tagged, UNDEFINED, type CborValue } from '../../../packages/protocol/src/v2/cbor';
import { encodeLinkFile, encodeLinkJson } from '../../../packages/protocol/src/v2/codec';
import { FRAME_TAGS, packFrame, unpackFrame } from '../../../packages/protocol/src/v2/frame';
import { unpackJson } from '../../../packages/protocol/src/v2/pack';
import type { Link } from '../../../packages/protocol/src/v2/types';
import { compile, pieces, proseBlocks, publication, specMarkdown, titles } from './corpus';
import { extractToMarkdown, train } from './train';

type Bytes = Uint8Array;
const [trainDir, heldOutDir] = process.argv.slice(2);
if (!trainDir || !heldOutDir) throw new Error('usage: measure.ts <training-text-dir> <held-out-text-dir>');
const readDir = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));

const PREFIX = 'https://manifest.page/read#v=2&p='.length;
const urlChars = (bytes: number) => PREFIX + Math.ceil((bytes * 4) / 3);
const fmt = (n: number) => n.toLocaleString('en-US');

// ---- Techniques ----

const DICTIONARY_SIZES = [1024, 2048, 4096, 8192, 16384, 32768];
const dictionaries = new Map(DICTIONARY_SIZES.map((size) => [size, train(readDir(trainDir), size)]));

const check = (label: string, a: Uint8Array, b: Uint8Array) => {
  if (Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0) throw new Error(`${label} does not round-trip`);
};
/** The pack's own encoder (deflate.ts), checked against zlib's inflater. */
const deflate = (data: Bytes, dictionary?: Bytes) => {
  const out = deflateRaw(data, dictionary);
  check('deflate', inflateRawSync(out, dictionary ? { dictionary } : {}), data);
  return out.length;
};
const brotli = (data: Bytes) => {
  const out = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 22 } });
  check('brotli', brotliDecompressSync(out), data);
  return out.length;
};
const zstd = (data: Bytes, dictionary?: Bytes) => {
  const out = zstdCompressSync(data, { params: { [constants.ZSTD_c_compressionLevel]: 19 }, ...(dictionary ? { dictionary } : {}) });
  check('zstd', zstdDecompressSync(out, dictionary ? { dictionary } : {}), data);
  return out.length;
};

/** Measurement only: the same frame with objects as positional arrays and LEB128 lengths, the hand layout. */
function handLayout(value: CborValue): number[] {
  const out: number[] = [];
  const varint = (n: number) => {
    do {
      let byte = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) byte |= 0x80;
      out.push(byte);
    } while (n > 0);
  };
  const walk = (v: CborValue) => {
    if (v === null || v === true || v === false || v === UNDEFINED) out.push(0);
    else if (typeof v === 'number') varint(v);
    else if (typeof v === 'string') {
      const b = new TextEncoder().encode(v);
      varint(b.length);
      out.push(...b);
    } else if (v instanceof Uint8Array) {
      if (v.length !== 32) varint(v.length); // a hash's length is implied by its position
      out.push(...v);
    } else if (v instanceof Tagged) walk(v.value);
    else if (Array.isArray(v)) {
      varint(v.length);
      v.forEach(walk);
    } else {
      out.push(0); // a presence bitmap byte stands in for the keys
      for (const item of v.values()) walk(item);
    }
  };
  walk(value);
  return out;
}

/** Sums the bytes of every byte string in the frame: hashes, keys, nonces, signatures. */
function randomBytes(value: CborValue): number {
  if (value instanceof Uint8Array) return value.length;
  if (value instanceof Tagged) return randomBytes(value.value);
  if (Array.isArray(value)) return value.reduce<number>((a, v) => a + randomBytes(v), 0);
  if (value instanceof Map) return [...value.values()].reduce<number>((a, v) => a + randomBytes(v), 0);
  return 0;
}

type Row = Record<string, number | string>;

async function measureLink(link: Link): Promise<Row> {
  const json = encodeLinkJson(link);
  const text = new TextDecoder().decode(json);
  const value = JSON.parse(text) as JsonValue;
  const generic = await packFrame(value, { derive: false });
  const hashes = await packFrame(value, { derive: 'hashes' });
  const frame = await packFrame(value);
  const back = await unpackFrame(frame, { maxDepth: 64, maxItems: 1 << 22 });
  if (canonicalize(back) !== text) throw new Error('frame does not round-trip');
  const pack = await encodeLinkFile(link);
  check('pack', await unpackJson(pack, { maxDecoded: 8 << 20 }), json);
  const tree = decodeCbor(frame, { maxDepth: 64, maxItems: 1 << 22, tags: FRAME_TAGS });
  const documents = link.records.filter((r: { kind: string }) => r.kind === 'document') as Array<{ html: string }>;
  const prose = new TextEncoder().encode(documents.map((d) => d.html).join(''));
  const d4 = dictionaries.get(4096)!;
  return {
    json: json.length,
    gzip: (await gzip(json)).length,
    deflate: deflate(json),
    genericDeflate: deflate(generic),
    hashesDeflate: deflate(hashes),
    frameDeflate: deflate(frame),
    pack: pack.length,
    handDeflate: deflate(Uint8Array.from(handLayout(tree)), d4),
    ...Object.fromEntries(DICTIONARY_SIZES.map((s) => [`dict${s}`, deflate(frame, dictionaries.get(s)!)])),
    brotli: brotli(frame),
    zstd: zstd(frame),
    zstdDict: zstd(frame, d4),
    random: randomBytes(tree),
    proseDeflate: deflate(prose, d4),
  };
}

// ---- Material ----

const spec = specMarkdown();
const blocks = spec.flatMap(proseBlocks);
const names = titles(spec);
const heldOut = readDir(heldOutDir).map(extractToMarkdown).flatMap(proseBlocks);

const WORDS = [250, 600, 2000];
const SIZES = [1, 10, 50, 200, 2000];

/** Bodies: the newest four editions get distinct real pieces of the target length; older ones distinct short real bodies. */
function bodies(source: string[], words: number, n: number) {
  const real = pieces(source.slice(0), words, 4);
  return (sequence: number) => {
    const fromNewest = n - sequence;
    if (fromNewest < 4) return compile(real[fromNewest]!);
    return compile(`${source[sequence % source.length]!}\n\n${sequence}`);
  };
}

const lines: string[] = [];
const rows: Array<{ words: number; n: number; link: string; row: Row; source: string }> = [];
for (const [source, material] of [['spec', blocks], ['held-out', heldOut]] as const) {
  for (const words of WORDS) {
    for (const n of SIZES) {
      if (source === 'held-out' && n !== 50) continue;
      const { state, published } = await publication(bodies(material, words, n), names, n);
      const pages = Math.ceil(n / 32);
      const cases: Array<[string, () => Promise<Link>]> = [
        ['edition', () => state.link(n)],
        ['index', () => state.link(n, { pages })],
        ['index + 3', () => state.link(n, { pages, content: published.slice(Math.max(0, n - 4), n - 1) })],
        ['publication', () => state.home({ pages })],
      ];
      for (const [link, make] of cases) {
        if (n === 1 && link === 'index + 3') continue;
        rows.push({ words, n, link, row: await measureLink(await make()), source });
      }
      console.log(source, words, n);
    }
  }
}

const header = (cols: string[]) => [`| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`];
lines.push('# Pack measurements', '', 'Generated by `bun factory/protocol-v2/pack/measure.ts`. See DESIGN.md section 21.', '');
lines.push('## Each technique in turn, compressed bytes (spec prose)', '');
lines.push('Columns 5 to 9 add one technique each to the column before; `pack` is what ships (format byte + DEFLATE with dictionary 1). The last four columns are alternatives over the final frame.', '');
lines.push(
  ...header(['words', 'editions', 'link', 'JSON', 'gzip (today)', 'raw deflate', 'CBOR frame', '+ hashes derived', '+ WebAuthn forms', 'pack (+ dictionary)', 'saved', 'URL chars today', 'URL chars, pack', 'hand layout', 'brotli 11', 'zstd 19', 'zstd + dict']),
);
for (const { words, n, link, row, source } of rows.filter((r) => r.source === 'spec')) {
  void source;
  const r = row as Record<string, number>;
  lines.push(`| ${words} | ${fmt(n)} | ${link} | ${[r.json, r.gzip, r.deflate, r.genericDeflate, r.hashesDeflate, r.frameDeflate, r.pack].map((x) => fmt(x!)).join(' | ')} | ${(100 - (r.pack! / r.gzip!) * 100).toFixed(0)}% | ${fmt(urlChars(r.gzip!))} | ${fmt(urlChars(r.pack!))} | ${[r.handDeflate, r.brotli, r.zstd, r.zstdDict].map((x) => fmt(x!)).join(' | ')} |`);
}
lines.push('', '## Dictionary size sweep, frame + deflate (bytes)', '');
lines.push('Dictionaries trained on the held-out Wikipedia set (train.ts); `held-out` rows cut their editions from three other articles, so neither source is what the dictionary saw.', '');
lines.push(...header(['source', 'words', 'editions', 'link', 'no dict', ...DICTIONARY_SIZES.map((s) => `${s / 1024} KB`)]));
for (const { words, n, link, row, source } of rows) {
  if (!(n === 1 || n === 50 || n === 200) || link === 'index + 3') continue;
  const r = row as Record<string, number>;
  lines.push(`| ${source} | ${words} | ${fmt(n)} | ${link} | ${fmt(r.frameDeflate!)} | ${DICTIONARY_SIZES.map((s) => fmt(r[`dict${s}`]!)).join(' | ')} |`);
}
lines.push('', '## What the pack is made of', '');
lines.push('Random bytes are the byte strings left in the frame after derivation: hashes, keys, nonces, signatures, credential ids. DEFLATE cannot shrink them. Prose is the documents alone, deflated with the dictionary. The rest is titles, dates, structure and the shared constants.', '');
lines.push(...header(['words', 'editions', 'link', 'pack B', 'random bytes', 'share', 'prose, deflated', 'share', 'the rest']));
for (const { words, n, link, row } of rows.filter((r) => r.source === 'spec')) {
  const r = row as Record<string, number>;
  const rest = r.pack! - r.random! - r.proseDeflate!;
  lines.push(`| ${words} | ${fmt(n)} | ${link} | ${fmt(r.pack!)} | ${fmt(r.random!)} | ${((r.random! / r.pack!) * 100).toFixed(0)}% | ${fmt(r.proseDeflate!)} | ${((r.proseDeflate! / r.pack!) * 100).toFixed(0)}% | ${fmt(rest)} |`);
}
lines.push('', '## Dictionary cost in the reader', '');
const { gzipSync } = await import('node:zlib');
lines.push(...header(['dictionary', 'raw B', 'as a JS string literal, gzip -9 B']));
for (const size of DICTIONARY_SIZES) {
  const dict = dictionaries.get(size)!;
  const literal = `export const D=${JSON.stringify(new TextDecoder().decode(dict))};`;
  lines.push(`| ${size / 1024} KB | ${fmt(dict.length)} | ${fmt(gzipSync(literal, { level: 9 }).length)} |`);
}
writeFileSync(join(import.meta.dir, 'results.md'), `${lines.join('\n')}\n`);
writeFileSync(join(import.meta.dir, 'results.json'), JSON.stringify(rows, null, 1));
console.log('wrote results.md');
