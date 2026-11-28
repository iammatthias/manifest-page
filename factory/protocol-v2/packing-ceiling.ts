// How far packing alone can stretch a link (DESIGN.md section 26.9, proposal, not built).
// Writes packing-ceiling.md beside this file.
// Run: bun factory/protocol-v2/packing-ceiling.ts --corpus DIR
//
// DIR holds Wikipedia plain-text extracts (MediaWiki API, prop=extracts&explaintext=1, fetched 2026-11-22),
// as DIR/train/*.json and DIR/eval/*.json. They are not committed (CC BY-SA text); the titles are listed in
// the output. Train and eval never share an article, and no eval article is one dictionary 1 was trained on
// (Gardening, Printing press, Jazz, Lighthouse, Typewriter, Punk rock, Bread, DESIGN 21.6).
//
// Every method is measured on the same bytes: the compiled HTML of the eval prose (real compiler), which is
// what a link's document carries. Every output is decoded and compared before it is counted.
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, constants, gzipSync, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { inflateRaw } from '../../packages/protocol/src/inflate';
import { deflateRaw } from '../../packages/protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../packages/protocol/src/v2/dictionary';
import { dictionaryBlock } from '../../packages/protocol/src/v2/pack';
import { compile } from './pack/corpus';

const at = process.argv.indexOf('--corpus');
if (at < 0) throw new Error('usage: --corpus DIR');
const DIR = process.argv[at + 1]!;
const EXCLUDE = new Set(['Gardening', 'Jazz', 'Bread', 'Typewriter', 'Punk_rock']);

const read = (set: string) =>
  readdirSync(join(DIR, set)).filter((f) => f.endsWith('.json') && !EXCLUDE.has(f.replace(/\.json$/, ''))).sort().map((f) => {
    const page = (JSON.parse(readFileSync(join(DIR, set, f), 'utf8')) as { query: { pages: Array<{ extract?: string }> } }).query.pages[0]!;
    return { title: f.replace(/\.json$/, ''), text: page.extract ?? '' };
  }).filter((a) => a.text.length > 1000);
/** Prose paragraphs only: no headings, no short lines. */
const paragraphs = (text: string) => text.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 80 && !p.startsWith('=='));
const train = read('train');
const evalSet = read('eval');
const trainParas = train.flatMap((a) => paragraphs(a.text));
const evalParas = evalSet.flatMap((a) => paragraphs(a.text));
const wc = (s: string) => s.split(/\s+/).filter(Boolean).length;
const enc = new TextEncoder();
/** Each paragraph compiled on its own (the compiler refuses more than one edition's 262,144 B), then joined. */
const htmlOf = (paras: string[]) => enc.encode(paras.map((p) => compile(p.replace(/[*_`#<>[\]\\]/g, ' ').replace(/^\s*(\d+)\./, '$1')).html).join(''));

function piece(words: number): { html: Uint8Array; words: number; chars: number } {
  const out: string[] = [];
  let n = 0;
  for (const p of evalParas) {
    if (n >= words) break;
    out.push(p);
    n += wc(p);
  }
  if (n < words) throw new Error(`eval corpus has ${n} words, fewer than ${words}`);
  return { html: htmlOf(out), words: n, chars: out.join('\n\n').length };
}

// ---- Dictionaries, trained on train only ----

const trainHtml = htmlOf(trainParas);
const tmp = mkdtempSync(join(tmpdir(), 'ceiling-'));
const samples: string[] = [];
for (let i = 0; i < trainParas.length; i += 4) {
  const f = join(tmp, `s${i}.html`);
  writeFileSync(f, htmlOf(trainParas.slice(i, i + 4)));
  samples.push(f);
}
function zstdTrain(size: number): Uint8Array {
  const out = join(tmp, `dict-${size}`);
  const r = Bun.spawnSync(['zstd', '--train', ...samples, `--maxdict=${size}`, '-o', out, '-q']);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return new Uint8Array(readFileSync(out));
}
const zdict32 = zstdTrain(32_768);
const zdict110 = zstdTrain(112_640);
/** A 32 KB DEFLATE dictionary: the content part of the trained zstd dictionary (its last 32 KiB), whose most useful bytes zstd puts last. */
const ddict32 = zstdTrain(65_536).slice(-32_768);

// ---- Methods ----

type Method = { name: string; encode: (b: Uint8Array) => Uint8Array; decode: (c: Uint8Array, n: number) => Uint8Array; script: string; native: string };
const inflateWith = (dict: Uint8Array) => {
  const preset = dictionaryBlock(dict);
  return (c: Uint8Array, n: number) => {
    const input = new Uint8Array(preset.length + c.length);
    input.set(preset);
    input.set(c, preset.length);
    return inflateRaw(input, dict.length + n + 16).output.subarray(dict.length);
  };
};
const gz = (b: Uint8Array) => gzipSync(b, { level: 9 }).length;
const METHODS: Method[] = [
  { name: 'today: DEFLATE, dictionary 1 (4 KB)', encode: (b) => deflateRaw(b, DICTIONARY_1), decode: inflateWith(DICTIONARY_1), script: `in the reader today (dictionary ${gz(DICTIONARY_1).toLocaleString('en-US')} B gzipped)`, native: 'every browser (deflate-raw), but no dictionary: the reader uses its own inflater' },
  { name: 'DEFLATE, 32 KB English dictionary', encode: (b) => deflateRaw(b, ddict32), decode: inflateWith(ddict32), script: `+${(gz(ddict32) - gz(DICTIONARY_1)).toLocaleString('en-US')} B gzipped over today`, native: 'as today' },
  { name: 'Brotli 11, built-in dictionary', encode: (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }), decode: (c) => brotliDecompressSync(c), script: 'a JS decoder carries the 122,784 B static dictionary: over the reader\'s remaining budget (DESIGN 21.9)', native: 'DecompressionStream("brotli") in Firefox 147 and Safari 18.4, not Chromium' },
  { name: 'Zstandard 19, 32 KB trained dictionary', encode: (b) => zstdCompressSync(b, { params: { [constants.ZSTD_c_compressionLevel]: 19 }, dictionary: zdict32 } as never), decode: (c) => zstdDecompressSync(c, { dictionary: zdict32 } as never), script: `a JS decoder plus the dictionary (${gz(zdict32).toLocaleString('en-US')} B gzipped)`, native: 'none (Firefox 138 behind a preference)' },
  { name: 'Zstandard 19, 110 KB trained dictionary', encode: (b) => zstdCompressSync(b, { params: { [constants.ZSTD_c_compressionLevel]: 19 }, dictionary: zdict110 } as never), decode: (c) => zstdDecompressSync(c, { dictionary: zdict110 } as never), script: `a JS decoder plus the dictionary (${gz(zdict110).toLocaleString('en-US')} B gzipped)`, native: 'none' },
];

// ---- An order-3 PPM model (PPM-C with exclusion), as a measured code length ----
// The bits an arithmetic coder driven by this model would emit, to within a few bytes. Not a shipped coder.

class Ppm {
  private ctx = Array.from({ length: 4 }, () => new Map<number, Map<number, number>>());
  bits = 0;
  code(data: Uint8Array, measure: boolean) {
    for (let i = 0; i < data.length; i++) {
      const s = data[i]!;
      const excluded = new Set<number>();
      let coded = false;
      for (let k = 3; k >= 0 && !coded; k--) {
        if (i < k) continue;
        let key = k;
        for (let j = 1; j <= k; j++) key = key * 256 + data[i - j]!;
        const table = this.ctx[k]!.get(key);
        if (!table) continue;
        let total = 0, distinct = 0, mine = 0;
        for (const [sym, c] of table) if (!excluded.has(sym)) { total += c; distinct++; if (sym === s) mine = c; }
        if (distinct === 0) continue;
        if (mine > 0) { if (measure) this.bits -= Math.log2(mine / (total + distinct)); coded = true; }
        else { if (measure) this.bits -= Math.log2(distinct / (total + distinct)); for (const sym of table.keys()) excluded.add(sym); }
      }
      if (!coded && measure) this.bits -= Math.log2(1 / (256 - excluded.size));
      for (let k = 0; k <= 3 && k <= i; k++) {
        let key = k;
        for (let j = 1; j <= k; j++) key = key * 256 + data[i - j]!;
        let table = this.ctx[k]!.get(key);
        if (!table) this.ctx[k]!.set(key, (table = new Map()));
        table.set(s, (table.get(s) ?? 0) + 1);
      }
    }
  }
}
const primedBase = (() => { const m = new Ppm(); m.code(trainHtml, false); return m; })();

// ---- Measure ----

const WORDS = [250, 1_000, 5_000, 20_000];
const b64 = (n: number) => Math.ceil((n * 4) / 3);
type Cell = { bytes: number; decodeMs: number };
const table: Array<{ words: number; html: number; text: number; cells: Cell[]; ppm: number; ppmPrimed: number; ppmMs: number }> = [];
for (const words of WORDS) {
  const p = piece(words);
  const cells: Cell[] = [];
  for (const m of METHODS) {
    const c = m.encode(p.html);
    const back = m.decode(c, p.html.length);
    if (Buffer.compare(Buffer.from(back), Buffer.from(p.html)) !== 0) throw new Error(`${m.name} did not round-trip at ${words}`);
    const times: number[] = [];
    for (let r = 0; r < 9; r++) { const t = performance.now(); m.decode(c, p.html.length); times.push(performance.now() - t); }
    times.sort((a, b) => a - b);
    cells.push({ bytes: c.length, decodeMs: times[4]! });
  }
  const cold = new Ppm();
  cold.code(p.html, true);
  // Primed: a copy of the model after the training text. Rebuilt per piece so pieces do not train each other.
  const t0 = performance.now();
  const primed = new Ppm();
  primed.code(trainHtml, false);
  const primeMs = performance.now() - t0;
  primed.code(p.html, true);
  table.push({ words: p.words, html: p.html.length, text: p.chars, cells, ppm: Math.ceil(cold.bits / 8), ppmPrimed: Math.ceil(primed.bits / 8), ppmMs: primeMs });
  console.log(words, cells.map((c) => c.bytes).join(' '), Math.ceil(cold.bits / 8), Math.ceil(primed.bits / 8));
}
void primedBase;

// ---- URL alphabets ----

const alphabets = [
  { name: 'Base64url (today)', bitsPerChar: 6, utf8PerChar: 1, note: 'A-Z a-z 0-9 - _; survives everything that keeps a URL' },
  { name: 'Base-81 (every RFC 3986 fragment character)', bitsPerChar: Math.log2(81), utf8PerChar: 1, note: "adds ! $ & ' ( ) * + , ; = : @ / ? . ~, which autolinkers trim from a link's end (DESIGN 21.9)" },
  { name: 'Base-94 (printable ASCII)', bitsPerChar: Math.log2(94), utf8PerChar: 1 + (13 / 94) * 2, note: '13 of its characters (" # % < > [ \\ ] ^ ` { \\| }) are percent-encoded to 3 characters when the URL is copied or parsed' },
  { name: 'Base2048 (11 bits per code point, 2-byte UTF-8)', bitsPerChar: 11, utf8PerChar: 2, note: 'a browser that copies the URL percent-encoded (reported for Chromium, not tested here) gives 6 characters per code point; link detection of non-ASCII runs in chat apps is untested' },
  { name: 'Base32768 (15 bits per code point, 3-byte UTF-8)', bitsPerChar: 15, utf8PerChar: 3, note: 'as Base2048; 9 characters per code point once percent-encoded' },
];

// ---- Write ----

const f = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (a: number, b: number) => `${a <= b ? '-' : '+'}${Math.abs(Math.round(((a - b) * 100) / b))}%`;
const md: string[] = [
  '# How far packing alone stretches a link',
  '',
  `Written by \`bun factory/protocol-v2/packing-ceiling.ts --corpus DIR\`. Eval prose: the Wikipedia articles ${evalSet.map((a) => a.title.replace(/_/g, ' ')).join(', ')} (plain-text extracts, paragraphs over 80 characters, fetched 2026-11-22), compiled by the real compiler. Dictionaries and the primed PPM model were trained on ${train.length} other articles (${train.map((a) => a.title.replace(/_/g, ' ')).join(', ')}): ${f(trainHtml.length)} B of HTML. Every compressed output was decoded and compared. Bytes are of the document alone, without the link's proof (about 900 URL characters at sequence 1, long-form.md).`,
  '',
  '## Packed bytes of the document',
  '',
  `| words | HTML B | ${METHODS.map((m) => m.name).join(' | ')} | PPM order 3, cold | PPM order 3, primed |`,
  `| --- | --- | ${METHODS.map(() => '---').join(' | ')} | --- | --- |`,
  ...table.map((r) => `| ${f(r.words)} | ${f(r.html)} | ${r.cells.map((c, i) => `${f(c.bytes)}${i ? ` (${pct(c.bytes, r.cells[0]!.bytes)})` : ''}`).join(' | ')} | ${f(r.ppm)} (${pct(r.ppm, r.cells[0]!.bytes)}) | ${f(r.ppmPrimed)} (${pct(r.ppmPrimed, r.cells[0]!.bytes)}) |`),
  '',
  'PPM cells are a measured code length (the bits an arithmetic coder driven by the model would emit), not a shipped coder. Primed means the model first read the training HTML, which the reader would have to ship and replay.',
  '',
  '## Link characters for the document alone (Base64url)',
  '',
  `| words | ${METHODS.map((m) => m.name).join(' | ')} | PPM primed |`,
  `| --- | ${METHODS.map(() => '---').join(' | ')} | --- |`,
  ...table.map((r) => `| ${f(r.words)} | ${r.cells.map((c) => f(b64(c.bytes))).join(' | ')} | ${f(b64(r.ppmPrimed))} |`),
  '',
  '## Words per character of link, the document alone',
  '',
  `| words | ${METHODS.map((m) => m.name).join(' | ')} | PPM primed |`,
  `| --- | ${METHODS.map(() => '---').join(' | ')} | --- |`,
  ...table.map((r) => `| ${f(r.words)} | ${r.cells.map((c) => (r.words / b64(c.bytes)).toFixed(3)).join(' | ')} | ${(r.words / b64(r.ppmPrimed)).toFixed(3)} |`),
  '',
  '## Decoder cost and decode time (20,000 words)',
  '',
  '| method | script in the reader | native decoder | decode ms |',
  '| --- | --- | --- | --- |',
  ...METHODS.map((m, i) => `| ${m.name} | ${m.script} | ${m.native} | ${table.at(-1)!.cells[i]!.decodeMs.toFixed(2)}${i >= 2 ? ' (native, Bun)' : ' (JS, the reader\'s inflater)'} |`),
  `| PPM order 3, primed | a model of about 2 KB plus the training text (${f(gz(trainHtml))} B gzipped) | none | priming alone ${f(table.at(-1)!.ppmMs)} ms in Bun, before the piece; decoding costs as much as this model's encoding |`,
  '',
  'Decode times: median of 9, Bun on this Mac. The DEFLATE rows run the reader\'s own JavaScript inflater; the Brotli and Zstandard rows run Bun\'s native library, so a JavaScript decoder in a phone\'s browser would be slower.',
  '',
  '## URL alphabets',
  '',
  'For a payload of 4,000 and 20,000 packed bytes. Characters as typed; bytes as UTF-8; "copied" is the length after percent-encoding, which is what a browser puts on the clipboard for a non-ASCII or reserved character.',
  '',
  '| alphabet | chars, 4,000 B | UTF-8 B | copied | chars, 20,000 B | against Base64url | note |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...alphabets.map((a) => {
    const c4 = Math.ceil((4000 * 8) / a.bitsPerChar);
    const c20 = Math.ceil((20000 * 8) / a.bitsPerChar);
    const copied = a.utf8PerChar === 1 ? c4 : a.name.startsWith('Base-94') ? Math.ceil(c4 * a.utf8PerChar) : c4 * a.utf8PerChar * 3;
    return `| ${a.name} | ${f(c4)} | ${f(c4 * (a.name.startsWith('Base-94') ? 1 : a.utf8PerChar))} | ${f(copied)} | ${f(c20)} | ${pct(c4, Math.ceil((4000 * 8) / 6))} chars | ${a.note} |`;
  }),
  '',
];
writeFileSync(join(import.meta.dir, 'packing-ceiling.md'), md.join('\n'));
console.log('wrote packing-ceiling.md');
