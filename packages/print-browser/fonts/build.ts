/**
 * Rebuilds the print font bundle from pinned upstream files: `bun fonts/build.ts`.
 *
 * Every source is fetched from a fixed commit or tag and checked against its recorded SHA-256
 * before use. The Latin, Hebrew and Arabic faces ship byte for byte as published. The CJK face
 * is subset with fontTools (pinned below) to a character set derived from GB 2312, JIS X 0208
 * and KS X 1001, because the full face is 8 MB. The script writes `files/`, `licenses/` and
 * `manifest.json`; the manifest records each file's source, digest, licence and, for fallback
 * faces, the code points it covers, so the print worker can load only the faces a text needs.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fontkit from 'fontkit';

const HERE = import.meta.dir;
const CACHE = join(HERE, '.cache');
const FONTTOOLS = 'fonttools==4.60.1';
const NOTO = 'https://raw.githubusercontent.com/notofonts/notofonts.github.io/ab2c1e2157930e8c211d6e26f52f68e6d52f02ad/fonts';
const CJK = 'https://raw.githubusercontent.com/notofonts/noto-cjk/Sans2.004/Sans';

type Entry = {
  id: string;
  file: string;
  family: string;
  style: string;
  url: string;
  license: string;
  subset?: { tool: string; charset: string };
};

const LICENSES: Record<string, string> = {
  'OFL-noto-latin-greek-cyrillic.txt': 'https://raw.githubusercontent.com/notofonts/latin-greek-cyrillic/ffaec0a756877220dbf718ce08b8479a0be82479/OFL.txt',
  'OFL-noto-hebrew.txt': 'https://raw.githubusercontent.com/notofonts/hebrew/3d639736161377dd9acf51441dd17e44daea0da4/OFL.txt',
  'OFL-noto-arabic.txt': 'https://raw.githubusercontent.com/notofonts/arabic/f1ba474be91d6a5d2cfcc4374bb03cc5f1011088/OFL.txt',
  'OFL-noto-cjk.txt': `${CJK}/LICENSE`,
};

const noto = (family: string, style: string) => `${NOTO}/${family}/unhinted/ttf/${family}-${style}.ttf`;

const ENTRIES: Entry[] = [
  ...(['Regular', 'Italic', 'Bold', 'BoldItalic'] as const).flatMap((style) => [
    { id: `noto-serif-${style.toLowerCase()}`, file: `NotoSerif-${style}.ttf`, family: 'Noto Serif', style, url: noto('NotoSerif', style), license: 'OFL-noto-latin-greek-cyrillic.txt' },
    { id: `noto-sans-${style.toLowerCase()}`, file: `NotoSans-${style}.ttf`, family: 'Noto Sans', style, url: noto('NotoSans', style), license: 'OFL-noto-latin-greek-cyrillic.txt' },
  ]),
  { id: 'noto-sans-mono-regular', file: 'NotoSansMono-Regular.ttf', family: 'Noto Sans Mono', style: 'Regular', url: noto('NotoSansMono', 'Regular'), license: 'OFL-noto-latin-greek-cyrillic.txt' },
  { id: 'noto-sans-hebrew-regular', file: 'NotoSansHebrew-Regular.ttf', family: 'Noto Sans Hebrew', style: 'Regular', url: noto('NotoSansHebrew', 'Regular'), license: 'OFL-noto-hebrew.txt' },
  { id: 'noto-naskh-arabic-regular', file: 'NotoNaskhArabic-Regular.ttf', family: 'Noto Naskh Arabic', style: 'Regular', url: noto('NotoNaskhArabic', 'Regular'), license: 'OFL-noto-arabic.txt' },
  {
    id: 'noto-sans-cjk-sc-regular-subset',
    file: 'NotoSansCJKsc-Regular-subset.otf',
    family: 'Noto Sans CJK SC',
    style: 'Regular',
    url: `${CJK}/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf`,
    license: 'OFL-noto-cjk.txt',
    subset: { tool: FONTTOOLS, charset: 'GB 2312 level 1 hanzi, JIS X 0208 level 1 kanji, KS X 1001 hangul, kana, CJK punctuation, fullwidth forms; layout features ccmp, kern, liga, mark, mkmk, palt, halt' },
  },
];

/** Which file draws each engine font ID (packages/print styles.ts) and the fallback order. */
const ROLES: Record<string, string> = {
  serif: 'noto-serif-regular',
  'serif-italic': 'noto-serif-italic',
  'serif-bold': 'noto-serif-bold',
  'serif-bold-italic': 'noto-serif-bolditalic',
  sans: 'noto-sans-regular',
  'sans-italic': 'noto-sans-italic',
  'sans-bold': 'noto-sans-bold',
  'sans-bold-italic': 'noto-sans-bolditalic',
  mono: 'noto-sans-mono-regular',
  hebrew: 'noto-sans-hebrew-regular',
  arabic: 'noto-naskh-arabic-regular',
  cjk: 'noto-sans-cjk-sc-regular-subset',
};
const FALLBACKS = ['hebrew', 'arabic', 'cjk'];

const RECORDED: Record<string, string> = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8'));

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');

async function fetchPinned(name: string, url: string): Promise<Uint8Array> {
  const cached = join(CACHE, name);
  const bytes = existsSync(cached) ? new Uint8Array(readFileSync(cached)) : new Uint8Array(await (await fetch(url)).arrayBuffer());
  writeFileSync(cached, bytes);
  const digest = sha256(bytes);
  const expected = RECORDED[url];
  if (expected === undefined) {
    console.log(`record ${url} ${digest}`);
    RECORDED[url] = digest;
  } else if (expected !== digest) {
    throw new Error(`${url}: expected sha256 ${expected}, got ${digest}`);
  }
  return bytes;
}

/** The CJK character set, from the national standards' code tables via CPython's codecs. */
function cjkCharset(): string {
  const script = String.raw`
import sys
chars = set()
def rows(codec, lead, trail):
    for a in lead:
        for b in trail:
            try:
                chars.add(bytes([a, b]).decode(codec))
            except UnicodeDecodeError:
                pass
rows('gb2312', range(0xB0, 0xD8), range(0xA1, 0xFF))
rows('euc_kr', range(0xB0, 0xC9), range(0xA1, 0xFF))
rows('euc_jp', range(0xB0, 0xD0), range(0xA1, 0xFF))
for lo, hi in [(0x3000, 0x303F), (0x3040, 0x30FF), (0x3130, 0x318F), (0x31F0, 0x31FF), (0xFF00, 0xFFEF)]:
    chars.update(chr(c) for c in range(lo, hi + 1))
sys.stdout.write(','.join('U+%04X' % ord(c) for c in sorted(chars)))
`;
  const run = Bun.spawnSync(['python3', '-I', '-c', script]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString();
}

function subset(input: string, output: string, unicodes: string) {
  const list = join(CACHE, 'cjk-unicodes.txt');
  writeFileSync(list, unicodes.replaceAll(',', '\n'));
  const run = Bun.spawnSync(['uvx', '--from', FONTTOOLS, 'pyftsubset', input, `--unicodes-file=${list}`, "--layout-features=ccmp,kern,liga,mark,mkmk,palt,halt", '--name-IDs=*', '--notdef-outline', `--output-file=${output}`]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
}

/** Sorted, merged [first, last] code point ranges of a face's cmap. */
function coverage(bytes: Uint8Array): [number, number][] {
  const font = fontkit.create(Buffer.from(bytes)) as fontkit.Font;
  const points = [...font.characterSet].sort((a, b) => a - b);
  const ranges: [number, number][] = [];
  for (const p of points) {
    const last = ranges.at(-1);
    if (last && last[1] === p - 1) last[1] = p;
    else ranges.push([p, p]);
  }
  return ranges;
}

mkdirSync(CACHE, { recursive: true });
mkdirSync(join(HERE, 'files'), { recursive: true });
mkdirSync(join(HERE, 'licenses'), { recursive: true });

for (const [name, url] of Object.entries(LICENSES)) {
  writeFileSync(join(HERE, 'licenses', name), await fetchPinned(name, url));
}

const files = [];
for (const entry of ENTRIES) {
  const upstream = await fetchPinned(`src-${entry.file}`, entry.url);
  const out = join(HERE, 'files', entry.file);
  if (entry.subset) subset(join(CACHE, `src-${entry.file}`), out, cjkCharset());
  else writeFileSync(out, upstream);
  const bytes = new Uint8Array(readFileSync(out));
  const font = fontkit.create(Buffer.from(bytes)) as fontkit.Font;
  const fallback = FALLBACKS.some((role) => ROLES[role] === entry.id);
  files.push({
    id: entry.id,
    file: entry.file,
    family: entry.family,
    style: entry.style,
    version: font.version,
    license: { spdx: 'OFL-1.1', file: `licenses/${entry.license}` },
    source: { url: entry.url, sha256: RECORDED[entry.url] },
    subset: entry.subset ?? null,
    sha256: sha256(bytes),
    bytes: bytes.length,
    glyphs: font.numGlyphs,
    coverage: fallback ? coverage(bytes) : null,
  });
}

writeFileSync(join(HERE, 'sources.json'), JSON.stringify(RECORDED, null, 2) + '\n');
writeFileSync(join(HERE, 'manifest.json'), JSON.stringify({ v: 1, shaper: 'fontkit@2.0.4', roles: ROLES, fallbacks: FALLBACKS, files }, null, 1) + '\n');
console.log(files.map((f) => `${f.file} ${f.bytes} ${f.glyphs} glyphs ${f.sha256.slice(0, 12)}`).join('\n'));

// The browser bundle finds the files through literal URLs, so the table is generated with them.
const urls = files.map((f) => `  '${f.file}': new URL('../fonts/files/${f.file}', import.meta.url),`).join('\n');
writeFileSync(
  join(HERE, '../src/font-urls.ts'),
  `/**
 * Same-origin addresses of the bundled font files, written by fonts/build.ts. Each is a literal
 * \`new URL(..., import.meta.url)\`, so the bundler emits the file as a hashed first-party asset;
 * in Bun the same call gives a file URL that \`fetch\` reads from disk.
 */
export const FONT_URLS: Readonly<Record<string, URL>> = {
${urls}
};
`,
);
