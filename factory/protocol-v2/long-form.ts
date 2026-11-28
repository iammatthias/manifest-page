// Long entries as a serial of parts (DESIGN.md section 26, proposal, not built), measured with the real
// link format 4 builder and packer (packages/protocol/src/v2/link.ts, codec.ts). Writes long-form.md
// and long-form.json beside this file. Run: bun factory/protocol-v2/long-form.ts
//
// SOFTWARE-KEY FIXTURES: the identity key is the test press's deterministic
// software key (16-byte credential ids). Not a passkey measurement. Prose is this repository's own
// Markdown (prose blocks only), compiled by the real compiler. Dots images are a 128 px grayscale WebP
// tone map of factory/experiments/image-treatments/samples/people.jpg (ImageMagick, q60; the study's photo, about 2.8 KB), the first real and the rest
// same-sized stand-ins whose image data is seeded random bytes, as measure-carry.ts does.
//
// What is real and what is added. Each part is built and packed as a real one-edition link
// whose document is the part's text and whose assets are the part's images, and every part URL is
// verified by inspectLink (stand-in content policy). The proposal adds one signed member that the
// engine lacks: the EditionRecord's `parts`, the ordered list of part hashes (32 bytes each). Its
// packed cost is measured separately, as raw DEFLATE with dictionary 1 of the CBOR array of n random
// 32-byte strings, and added to every part. Random hashes do not compress, so the addition is within a
// few bytes of what a packed member would cost; it is labelled "added" in the tables.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeBase64Url } from '../../packages/protocol/src/base64url';
import type { AssetRecord, DocumentRecord } from '../../packages/protocol/src/records';
import type { PublishedEdition } from '../../packages/protocol/src/v2/build';
import { encodeCbor } from '../../packages/protocol/src/v2/cbor';
import { encodeLinkFile, encodeLinkUrl } from '../../packages/protocol/src/v2/codec';
import { deflateRaw } from '../../packages/protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../packages/protocol/src/v2/dictionary';
import { inspectLink } from '../../packages/protocol/src/v2/link';
import { recordHash2, type EditionRecord2 } from '../../packages/protocol/src/v2/types';
import { makePress, NOW, PROFILE, standInPolicy } from '../../packages/protocol/test/v2/press';
import { compile, proseBlocks, words as wordCount } from './pack/corpus';

const ROOT = join(import.meta.dir, '../..');
const LIMITS = { urlChars: 32_768, urlPacked: 24_000, filePacked: 2 * 1024 * 1024, documentBytes: 262_144, assets: 3 };
const PREFIX = 'https://manifest.page/read#v=2&p='.length;
const STORE = 100 * 1024;
/** Section 24.7's measured fixed part of a publication value, the model's constant for the store column. */
const STORE_FIXED = 1_590;

// ---- Material ----

const files = Bun.spawnSync(['git', 'ls-files', '*.md'], { cwd: ROOT }).stdout.toString().trim().split('\n').sort();
const blocks = (await Promise.all(files.map((f) => Bun.file(join(ROOT, f)).text()))).flatMap(proseBlocks);
const htmlOf = new Map<number, string>();
const blockHtml = (i: number) => {
  const k = i % blocks.length;
  if (!htmlOf.has(k)) htmlOf.set(k, compile(blocks[k]!).html);
  return htmlOf.get(k)!;
};

let seed = 0x2026_1123;
const random = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    out[i] = seed >>> 24;
  }
  return out;
};
const toneMap = new Uint8Array(Bun.spawnSync(['magick', join(ROOT, 'factory/experiments/image-treatments/samples/people.jpg'), '-resize', '128x', '-colorspace', 'Gray', '-strip', '-quality', '60', 'webp:-']).stdout);
function standIn(base: Uint8Array): Uint8Array {
  const out = new Uint8Array(base);
  for (let at = 12; at + 8 <= out.length; ) {
    const type = String.fromCharCode(...out.subarray(at, at + 4));
    const length = out[at + 4]! | (out[at + 5]! << 8) | (out[at + 6]! << 16) | (out[at + 7]! << 24);
    if (type === 'VP8 ' || type === 'VP8L') out.set(random(length - 10), at + 8 + 10);
    at += 8 + length + (length & 1);
  }
  return out;
}
const dots = (first: boolean): AssetRecord => {
  const data = first ? toneMap : standIn(toneMap);
  return { v: 2, kind: 'asset', treatment: { kind: 'dots' }, mediaType: 'image/webp', width: 128, height: 85, byteLength: data.length, data: encodeBase64Url(data), external: null } as unknown as AssetRecord;
};

/** One block of the piece: a paragraph (images empty) or one image (html empty). A part may end after either. */
type Unit = { html: string; words: number; images: AssetRecord[] };

/** A piece of about `words` words from block `start`, with `images` dots images spread evenly between paragraphs. */
function pieceOf(words: number, images: number, start: number): Unit[] {
  const paras: Unit[] = [];
  let n = 0;
  for (let i = start; n < words; i++) {
    const w = wordCount(blocks[i % blocks.length]!);
    paras.push({ html: blockHtml(i), words: w, images: [] });
    n += w;
  }
  const after = new Map<number, number>();
  for (let k = 0; k < images; k++) {
    const at = Math.min(paras.length - 1, Math.floor(((k + 1) * paras.length) / (images + 1)));
    after.set(at, (after.get(at) ?? 0) + 1);
  }
  const units: Unit[] = [];
  let made = 0;
  for (const [i, p] of paras.entries()) {
    units.push(p);
    for (let k = 0; k < (after.get(i) ?? 0); k++) units.push({ html: '', words: 0, images: [dots(made++ === 0)] });
  }
  return units;
}

// ---- One part as a real link ----

const press = await makePress();

async function partOf(units: Unit[], title: string) {
  const images = units.flatMap((u) => u.images);
  const hashes = await Promise.all(images.map(recordHash2));
  let html = '';
  let i = 0;
  for (const u of units) {
    html += u.html;
    for (const _ of u.images) html += `<p><img data-asset="${hashes[i++]}" alt=""></p>`;
  }
  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html };
  const order = images.map((image, j) => ({ image, hash: hashes[j]! })).sort((a, b) => Buffer.compare(Buffer.from(a.hash, 'base64url'), Buffer.from(b.hash, 'base64url')));
  const edition: EditionRecord2 = {
    v: 1, kind: 'edition', publisherId: press.publisher.publisherId, publicationId: press.publication.publicationId, sequence: 1, previous: null,
    title, createdAt: '2026-11-21T11:00:00.000Z', publicationHash: press.publicationHash, documentHash: await recordHash2(document),
    assetHashes: order.map((o) => o.hash), sourceHash: null,
  };
  const published: PublishedEdition = { edition, document, assets: order.map((o) => o.image), publication: press.publication };
  const link = await (await press.state([published])).link(1);
  return { link, document, assets: order.map((o) => o.image), htmlBytes: new TextEncoder().encode(html).length, words: units.reduce((n, u) => n + u.words, 0), images: images.length };
}

type Packed = { chars: number; packed: number; ok: boolean; url: string | null };
/** The part's URL, or null when the packer refuses it (over the URL payload or 1 MiB decoded). */
async function urlOf(part: Awaited<ReturnType<typeof partOf>>): Promise<Packed> {
  try {
    const url = await encodeLinkUrl(part.link as never);
    return { chars: url.length, packed: Math.ceil(((url.length - PREFIX) * 3) / 4), ok: true, url };
  } catch {
    return { chars: Infinity, packed: Infinity, ok: false, url: null };
  }
}

// ---- What each pointer form adds to a part ----
// Hashes and addresses are carried as CBOR byte and text strings inside the packed frame. Random hashes do not
// compress, so DEFLATE (dictionary 1) of the CBOR of k random 32-byte strings is within a few bytes of their packed
// cost. Memoized per k so a split and its measurement reserve the same bytes.
const hashMemo = new Map<number, number>();
const hashesBytes = (k: number) => {
  if (k <= 0) return 0;
  if (!hashMemo.has(k)) hashMemo.set(k, deflateRaw(encodeCbor(Array.from({ length: k }, () => random(32))), DICTIONARY_1).length - 2);
  return hashMemo.get(k)!;
};
const addressMemo = new Map<number, number>();
/** n hashes and n addresses of a plausible author host, `https://files.example.org/<publication>/<entry>/part-NN.manifest`. */
const addressesBytes = (n: number) => {
  if (!addressMemo.has(n)) {
    const slug = encodeBase64Url(random(6));
    const items = Array.from({ length: n }, (_, k) => [random(32), `https://files.example.org/field-notes/${slug}/part-${String(k + 1).padStart(2, '0')}.manifest`]);
    addressMemo.set(n, deflateRaw(encodeCbor(items as never), DICTIONARY_1).length - 2);
  }
  return addressMemo.get(n)!;
};

/**
 * The pointer forms compared. Every form but `chain` puts the same signed proof in every part.
 * - list: the signed EditionRecord names every part's hash in order (32 B a part, in every part).
 * - tree: the record names a root over the part hashes and their count; each part carries its index path.
 * - chain: only part 1 is a signed link; each later part is its document, images and the next part's hash, with no proof.
 * - list + addresses: the list, with an author's address for every part.
 */
type Pointer = 'list' | 'tree' | 'chain' | 'list + addresses';
const POINTERS: Pointer[] = ['list', 'tree', 'chain', 'list + addresses'];
const extraOf = (pointer: Pointer, n: number) =>
  n <= 1 ? 0 : pointer === 'list' ? hashesBytes(n) : pointer === 'tree' ? hashesBytes(1 + Math.ceil(Math.log2(n))) + 1 : pointer === 'chain' ? hashesBytes(1) + 1 : addressesBytes(n);

// ---- Fitting ----

type Carrier = { name: string; kind: 'url'; chars: number } | { name: string; kind: 'file' };
const CARRIERS: Carrier[] = [
  { name: 'QR (2,953)', kind: 'url', chars: 2_953 },
  { name: '4,000 (iMessage, Slack, Discord)', kind: 'url', chars: 4_000 },
  { name: '8,192 link', kind: 'url', chars: 8_192 },
  { name: '32 KB link', kind: 'url', chars: LIMITS.urlChars },
  { name: 'file', kind: 'file' },
];

/** A chain part after the first: one format byte, then DEFLATE (dictionary 1) of the CBOR of its HTML, its images and the next hash. */
function bareBytes(units: Unit[]) {
  const html = units.map((u) => u.html).join('');
  const images = units.flatMap((u) => u.images).map((a) => [a.width, a.height, a.byteLength, Buffer.from((a as { data: string }).data, 'base64url')]);
  return 1 + deflateRaw(encodeCbor([html, images, random(32)] as never), DICTIONARY_1).length;
}

/** The size of a part on the carrier: URL characters, or packed file bytes. Infinity when the packer refuses it. */
async function sizeOf(units: Unit[], carrier: Carrier, extraBytes: number, bare: boolean): Promise<number> {
  if (units.flatMap((u) => u.images).length > LIMITS.assets) return Infinity;
  const htmlBytes = new TextEncoder().encode(units.map((u) => u.html).join('')).length;
  if (bare) {
    const b = bareBytes(units);
    if (carrier.kind === 'file') return htmlBytes > LIMITS.documentBytes ? Infinity : b;
    return b > LIMITS.urlPacked ? Infinity : PREFIX + Math.ceil((b * 4) / 3);
  }
  const part = await partOf(units, 'Part');
  if (carrier.kind === 'file') {
    if (part.htmlBytes > LIMITS.documentBytes) return Infinity;
    return (await encodeLinkFile(part.link as never)).length + extraBytes;
  }
  const u = await urlOf(part);
  return u.ok && u.packed + extraBytes <= LIMITS.urlPacked ? u.chars + Math.ceil((extraBytes * 4) / 3) : Infinity;
}
const limitOf = (carrier: Carrier) => (carrier.kind === 'file' ? LIMITS.filePacked : carrier.chars);
const fits = async (units: Unit[], carrier: Carrier, extraBytes: number, bare = false) => (await sizeOf(units, carrier, extraBytes, bare)) <= limitOf(carrier);

/** Greedy split at paragraph and image boundaries: each part takes the most blocks that fit (bisection; fit is monotone in length). */
async function split(units: Unit[], carrier: Carrier, extraBytes: number, pointer: Pointer = 'list'): Promise<Unit[][] | null> {
  const parts: Unit[][] = [];
  let a = 0;
  while (a < units.length) {
    const bare = pointer === 'chain' && parts.length > 0;
    if (!(await fits(units.slice(a, a + 1), carrier, extraBytes, bare))) return null;
    let lo = a + 1, hi = units.length;
    if (await fits(units.slice(a, hi), carrier, extraBytes, bare)) lo = hi;
    else {
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (await fits(units.slice(a, mid), carrier, extraBytes, bare)) lo = mid;
        else hi = mid;
      }
    }
    parts.push(units.slice(a, lo));
    a = lo;
  }
  return parts;
}

/** Split until the reserved pointer cost matches the part count it produces. */
async function splitWith(units: Unit[], carrier: Carrier, pointer: Pointer) {
  let n = 1;
  for (let round = 0; round < 8; round++) {
    const parts = await split(units, carrier, extraOf(pointer, Math.max(n, 2)), pointer);
    if (!parts) return null;
    if (parts.length <= Math.max(n, 2) || (parts.length === 1 && n === 1)) return parts;
    n = parts.length;
  }
  throw new Error('split did not settle');
}

/** Total and largest size of a split under a pointer form, every part at its real size. */
async function sizesOf(parts: Unit[][], carrier: Carrier, pointer: Pointer) {
  const extra = extraOf(pointer, parts.length);
  let total = 0, largest = 0;
  for (const [k, u] of parts.entries()) {
    const bare = pointer === 'chain' && k > 0;
    const size = await sizeOf(u, carrier, bare ? 0 : extra, bare);
    total += size;
    largest = Math.max(largest, size);
  }
  return { total, largest };
}

// ---- 1. What one link holds ----

async function largestWords(images: number, carrier: Carrier) {
  const units = pieceOf(40_000, 0, 0);
  for (let k = 0; k < images; k++) units[k]!.images.push(dots(k === 0));
  if (!(await fits(units.slice(0, Math.max(1, images)), carrier, 0))) return 0;
  let lo = Math.max(1, images), hi = units.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (await fits(units.slice(0, mid), carrier, 0)) lo = mid;
    else hi = mid;
  }
  return units.slice(0, lo).reduce((n, u) => n + u.words, 0);
}

const single: Array<{ carrier: string; byImages: number[] }> = [];
for (const carrier of CARRIERS) {
  const byImages: number[] = [];
  for (const images of [0, 1, 2, 3]) byImages.push(await largestWords(images, carrier));
  single.push({ carrier: carrier.name, byImages });
  console.log('single', carrier.name, byImages.join(' / '));
}
const empty = await urlOf(await partOf([{ html: '<p>.</p>', words: 1, images: [] }], 'Part'));

// ---- 2. Long pieces as parts ----

/**
 * MODELLED, not the real value packer: the entry's documents and images in the passkey value's content form
 * (section 23.1), DEFLATE with dictionary 1, plus its row (55 B) and parts list, plus the 1,590 B fixed part of a
 * publication value (section 24.7).
 */
function storeBytes(parts: Array<Awaited<ReturnType<typeof partOf>>>) {
  const content: unknown[] = [];
  for (const p of parts) {
    content.push([0, p.document.html]);
    for (const a of p.assets) content.push([2, 2, a.width, a.height, a.byteLength, Buffer.from((a as { data: string }).data, 'base64url')]);
  }
  return deflateRaw(encodeCbor(content as never), DICTIONARY_1).length + 55 + hashesBytes(parts.length) + STORE_FIXED;
}
/** Studio's Safari tone map (gray JPEG, image-treatments.md "As shipped"): an image does not compress, so each costs its own size. */
const SAFARI_TONE_MAP = 3_453;

type Variant = { parts: number; total: number; largest: number };
type Row = {
  words: number; images: number; carrier: string;
  list: (Variant & { verifyMs: number; proofShare: number }) | null;
  tree: Variant | null; chain: Variant | null; addresses: Variant | null;
  store: number | null; storeSafari: number | null;
};
const rows: Row[] = [];
const PIECES = [5_000, 10_000, 20_000];
const IMAGES = [0, 5, 15];
const proofFile = (await encodeLinkFile((await partOf([{ html: '<p>.</p>', words: 1, images: [] }], 'Part')).link as never)).length;
for (const words of PIECES) {
  for (const images of IMAGES) {
    const units = pieceOf(words, images, 1_000 + words);
    let stored: number | null = null;
    for (const carrier of CARRIERS.filter((c) => c.name !== 'QR (2,953)' && !c.name.startsWith('4,000'))) {
      const row: Row = { words, images, carrier: carrier.name, list: null, tree: null, chain: null, addresses: null, store: null, storeSafari: null };
      rows.push(row);
      for (const pointer of POINTERS) {
        const parts = await splitWith(units, carrier, pointer);
        if (!parts) continue;
        const { total, largest } = await sizesOf(parts, carrier, pointer);
        const v = { parts: parts.length, total, largest };
        if (pointer === 'tree') row.tree = v;
        if (pointer === 'chain') row.chain = v;
        if (pointer === 'list + addresses') row.addresses = v;
        if (pointer !== 'list') continue;
        const built = await Promise.all(parts.map((u, k) => partOf(u, `Part ${k + 1}`)));
        // Verify every part as the reader would, over the transport its carrier uses. Transports are encoded before
        // the clock starts; one warm-up run, then the median of 3. Bun on this Mac.
        const transports = await Promise.all(built.map(async (p) => (carrier.kind === 'url' ? { form: 'url' as const, url: (await urlOf(p)).url! } : { form: 'file' as const, bytes: await encodeLinkFile(p.link as never) })));
        const times: number[] = [];
        for (let run = 0; run < 4; run++) {
          const t0 = performance.now();
          for (const [k, t] of transports.entries()) {
            const r = await inspectLink(t, { profile: PROFILE, contentPolicy: standInPolicy, now: NOW });
            if (r.status !== 'verified') throw new Error(`part ${k + 1} of ${words}/${images}/${carrier.name}: ${r.status}`);
          }
          if (run > 0) times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        stored ??= storeBytes(built);
        const proof = (carrier.kind === 'url' ? empty.chars : proofFile) + (carrier.kind === 'url' ? Math.ceil((extraOf('list', parts.length) * 4) / 3) : extraOf('list', parts.length));
        row.list = { ...v, verifyMs: Math.round(times[1]! * 10) / 10, proofShare: Math.round((proof * parts.length * 100) / total) };
        row.store = stored;
        row.storeSafari = stored + images * (SAFARI_TONE_MAP - toneMap.length);
      }
      console.log(words, images, carrier.name, ['list', 'tree', 'chain', 'addresses'].map((k) => { const v = row[k as 'tree']; return v ? `${k} ${v.parts}/${v.total}` : `${k} –`; }).join('  '));
    }
  }
}

// ---- The proof at a realistic place in the publication ----

/** An empty part as edition 100 of a publication: its inclusion path is no longer empty. */
async function emptyAt(sequence: number) {
  const before = await press.editions(sequence - 1);
  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>.</p>' };
  const edition: EditionRecord2 = {
    v: 1, kind: 'edition', publisherId: press.publisher.publisherId, publicationId: press.publication.publicationId, sequence,
    previous: await recordHash2(before.at(-1)!.edition), title: 'Part', createdAt: '2026-11-21T11:00:00.000Z', publicationHash: press.publicationHash,
    documentHash: await recordHash2(document), assetHashes: [], sourceHash: null,
  };
  const all = [...before, { edition, document, assets: [], publication: press.publication }];
  const link = await (await press.state(all)).link(sequence);
  return { chars: (await encodeLinkUrl(link as never)).length, path: (link as { path: unknown[] }).path.length };
}
const at100 = await emptyAt(100);
const at1000 = await emptyAt(1000);

// ---- Write ----

writeFileSync(join(import.meta.dir, 'long-form.json'), `${JSON.stringify({ empty: empty.chars, at100, at1000, toneMap: toneMap.length, pointers: [2, 5, 10, 20, 40].map((n) => ({ n, list: extraOf('list', n), tree: extraOf('tree', n), chain: extraOf('chain', n), addresses: extraOf('list + addresses', n) })), single, rows }, null, 2)}\n`);
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toLocaleString('en-US'));
const v = (x: Variant | null) => (x ? `${x.parts} / ${fmt(x.total)}` : '–');
const md: string[] = [
  '# Long entries as a serial of parts',
  '',
  `Written by \`bun factory/protocol-v2/long-form.ts\`. Link format 4, built by \`linkOf\` and packed by \`encodeLinkUrl\` / \`encodeLinkFile\`; every part of the list form was verified by \`inspectLink\` with the stand-in content policy. Software-key fixtures, 16-byte credential ids. Prose: this repository's Markdown, real compiler. Dots: 128 px gray WebP tone map of the image study's people photo, ${fmt(toneMap.length)} B each, the rest same-sized random stand-ins.`,
  '',
  'What is measured and what is designed. Each part is packed as a real one-edition link of its own, signed on its own at sequence 1. In the design all parts share one signed EditionRecord and one signature; that record also names the parts (`parts`), which the engine lacks, so the pointer bytes are added to each part from the measured DEFLATE of their CBOR (script header). Every part carries the same proof bytes either way, so the sizes hold; "one signature covers every part" is designed, not measured.',
  '',
  '## One link: the most words that fit',
  '',
  `A part with no text is ${fmt(empty.chars)} URL characters at sequence 1 (the key history, head, signature and records). As edition 100 it is ${fmt(at100.chars)} (${at100.path} path hashes), as edition 1,000 ${fmt(at1000.chars)} (${at1000.path}); about 43 characters a path hash, at most 16. A 64-byte credential id adds about 58 B (DESIGN 24.7). Words are whole paragraphs, so a cell is the largest paragraph boundary under the limit. The file is bound by the 262,144-byte document limit, not the 2 MiB pack. Three images is today's per-entry limit.`,
  '',
  '| carrier | 0 images | 1 dots | 2 dots | 3 dots |',
  '| --- | --- | --- | --- | --- |',
  ...single.map((s) => `| ${s.carrier} | ${s.byImages.map(fmt).join(' | ')} |`),
  '',
  '## Long pieces, list form',
  '',
  'Split once at paragraph and image boundaries, at most 3 images a part, greedily for the chosen carrier. Each carrier row is a different publish-time choice: the parts are signed, so one entry has one split. Total: URL characters for links, packed bytes for files. Verify: every part through `inspectLink`, transports encoded before timing, one warm-up then the median of 3, Bun on this Mac; a phone is several times slower. Store: MODELLED, not the real value packer (`storeBytes` in the script), the whole entry with every part against 100 KB = 102,400 B; the Safari column uses Studio\'s 3,453 B gray JPEG tone maps. Proof share: the share of the total that is the proof and parts list repeated in every part.',
  '',
  '| words | dots | carrier | parts | total | largest part | verify ms | proof share | store B | margin | store, Safari tone maps | margin |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${fmt(r.words)} | ${r.images} | ${r.carrier} | ${fmt(r.list?.parts)} | ${fmt(r.list?.total)} | ${fmt(r.list?.largest)} | ${r.list?.verifyMs ?? '–'} | ${r.list ? `${r.list.proofShare}%` : '–'} | ${fmt(r.store)} | ${r.store === null ? '–' : fmt(STORE - r.store)} | ${fmt(r.storeSafari)} | ${r.storeSafari === null ? '–' : fmt(STORE - r.storeSafari)} |`),
  '',
  '## Pointer forms compared: parts / total',
  '',
  'list: the signed record names every part hash. tree: a root and count, each part its path. chain: only part 1 is a signed link; later parts are document, images and the next hash with no proof. list + addresses: the list with an author address per part.',
  '',
  '| words | dots | carrier | list | tree | chain | list + addresses |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${fmt(r.words)} | ${r.images} | ${r.carrier} | ${v(r.list)} | ${v(r.tree)} | ${v(r.chain)} | ${v(r.addresses)} |`),
  '',
  '## Packed bytes each pointer form adds to a part',
  '',
  '| parts | list | tree | chain (part 1, and each later part) | list + addresses |',
  '| --- | --- | --- | --- | --- |',
  ...[2, 5, 10, 20, 40].map((n) => `| ${n} | ${extraOf('list', n)} | ${extraOf('tree', n)} | ${extraOf('chain', n)} | ${extraOf('list + addresses', n)} |`),
  '',
];
writeFileSync(join(import.meta.dir, 'long-form.md'), md.join('\n'));
console.log('wrote long-form.md');
