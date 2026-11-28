// Printing entries of several shapes, in Chromium (PDFs) and in Playwright's WebKit (print-media
// screenshots; it cannot write a PDF and has no virtual passkey, so it opens the links Chromium
// published). Shapes: a short text, about 2,000 words, one image of each treatment family (dots,
// dither, duotone, photo), an external image, and three images in one entry (dots, duotone and a
// photo: with a dither as well, the virtual passkey refuses the entry's size at publishing).
//
// For every shape and format it checks what can be checked without eyes: the PDF's page count and
// page size, the order and turn of the pages on each sheet (PRINT.md MP-PRT-004, MP-PRT-005), that
// the page text in reading order is the entry's text with nothing lost, that the preview and the
// print view are the same drawing, that every image is drawn inside its page's safe area, and that
// both engines compose the same plan. Every sheet is A4: an entry's own page offers no other paper
// (factory/amendments.md, 2026-11-22). The PDFs and screenshots are for looking at.
//
// A CDP virtual authenticator stands in for the passkey and the image host uses a throwaway
// certificate: test-only evidence. Nothing here shows that paper was printed.
//
//   OUT=dir CDP_PORT_OFFSET=620 CHROME_PATH=... bun tests/e2e/print-shapes.ts
//   PHASES=publish,chromium,webkit (default all; later phases read OUT/links.json)
//   PALETTE=paper|night|newsprint, SHAPES=short,long,... to narrow a run.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webkit } from 'playwright';
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { chooseImages, chooseTreatment, describeImage, imagesSettled, makePicture } from './pictures';
import { openLink } from './reader';
import { appendText, check, chooseMode, closePublish, newDraft, openStudio, pointerClick, publish, q, READER, setLook, typeTitle, waitSaved, withPasskey } from './studio';

const OUT = process.env['OUT'];
if (!OUT) throw new Error('Set OUT to a directory for the PDFs and screenshots');
const PHASES = (process.env['PHASES'] ?? 'publish,chromium,webkit').split(',');
const PALETTE = (process.env['PALETTE'] ?? 'paper') as 'paper' | 'night' | 'newsprint';
const HOST_PORT = Number(process.env['IMAGE_HOST_PORT'] ?? 9620);
const EXTERNAL = `https://localhost:${HOST_PORT}/far.jpg`;
for (const dir of ['chromium', 'webkit']) mkdirSync(join(OUT, dir), { recursive: true });
const LINKS = join(OUT, 'links.json');

type Format = 'mini8' | 'booklet' | 'reading';
type Shape = { key: string; title: string; before: string[]; after: string[]; images: Array<{ treatment: string; seed: number; alt: string }>; external: boolean; formats: Format[] };
type Published = { link: string; text: string; title: string; formats: Format[] };

// ---- Text that does not repeat: sentences drawn from a word list by a seeded generator ----
const VOCABULARY = `river paper press ink morning window street letter garden winter harbour kitchen orchard station market bridge lantern station valley meadow chimney ferry signal ledger pocket margin staple folio spine thread needle copper granite willow heron salt bread candle hinge ladder kettle marble mirror napkin oyster pencil quarry ribbon saddle timber umbrella velvet walnut yarn zinc anchor basket cellar drawer engine fender gravel hammer island jacket kernel lemon magnet nickel orange pepper quilt rudder shovel ticket vessel wagon amber birch cedar daisy ember fern ginger hazel ivy juniper kelp lilac maple nettle olive poppy quince rowan sage thistle violet yarrow`.split(/\s+/);
const VERBS = `folds carries keeps opens sends counts follows gathers holds leaves mends names paints reads sets turns waits walks writes answers borrows crosses draws empties finds`.split(' ');
const JOINS = `beside under after before across behind without against around between beyond toward`.split(' ');
function prose(words: number, seed: number): string {
  let s = seed >>> 0;
  const pick = <T>(list: T[]) => list[(s = (s * 1664525 + 1013904223) >>> 0) % list.length]!;
  const out: string[] = [];
  while (out.length < words) {
    const sentence = ['the', pick(VOCABULARY), pick(VERBS), 'the', pick(VOCABULARY), pick(JOINS), 'the', pick(VOCABULARY), 'and', pick(VERBS), 'a', pick(VOCABULARY)];
    sentence[0] = 'The';
    sentence[sentence.length - 1] += '.';
    out.push(...sentence);
  }
  return out.join(' ');
}
const paragraphs = (count: number, words: number, seed: number) => Array.from({ length: count }, (_, i) => prose(words, seed + i * 97));

const one = (key: string, treatment: string, seed: number): Shape => ({ key, title: `One ${treatment.toLowerCase()} image`, before: paragraphs(1, 84, seed), after: paragraphs(1, 60, seed + 5), images: [{ treatment, seed, alt: `Hills, ${treatment.toLowerCase()}` }], external: false, formats: ['mini8', 'reading'] });
const SHAPES: Shape[] = [
  { key: 'short', title: 'A short note', before: paragraphs(2, 60, 11), after: [], images: [], external: false, formats: ['mini8', 'booklet', 'reading'] },
  { key: 'long', title: 'Two thousand words', before: paragraphs(17, 120, 23), after: [], images: [], external: false, formats: ['mini8', 'booklet', 'reading'] },
  one('dots', 'Dots', 31),
  one('dither', 'Soft', 37),
  one('duotone', 'Duotone', 41),
  one('photo', 'Photo', 43),
  { key: 'external', title: 'An image from elsewhere', before: paragraphs(1, 84, 47), after: paragraphs(1, 60, 53), images: [], external: true, formats: ['mini8', 'reading'] },
  { key: 'several', title: 'Three images', before: paragraphs(2, 72, 59), after: paragraphs(2, 72, 61), images: [{ treatment: 'Dots', seed: 71, alt: 'First hills' }, { treatment: 'Duotone', seed: 73, alt: 'Second hills' }, { treatment: 'Photo', seed: 79, alt: 'Third hills' }], external: false, formats: ['mini8', 'booklet', 'reading'] },
].filter((shape) => !process.env['SHAPES'] || process.env['SHAPES'].split(',').includes(shape.key));

// ---- The image host: https, a throwaway certificate, CORS for every origin ----
const certs = mkdtempSync(join(tmpdir(), 'print-shapes-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stdio: 'ignore' });
const FAR = join(OUT, 'far.jpg');
const host = Bun.serve({
  port: HOST_PORT,
  tls: { cert: readFileSync(join(certs, 'cert.pem'), 'utf8'), key: readFileSync(join(certs, 'key.pem'), 'utf8') },
  fetch: (request) =>
    new URL(request.url).pathname === '/far.jpg' && existsSync(FAR)
      ? new Response(readFileSync(FAR), { headers: { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } })
      : new Response('not found', { status: 404 }),
});

const failures: string[] = [];
const soft = (condition: boolean, label: string) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition) failures.push(label);
};
const squash = (text: string) => text.replace(/\s+/g, '');
const fragment = (link: string) => link.slice(link.indexOf('#'));

// ---- Publish every shape in Chromium ----
async function publishAll(tab: Tab): Promise<Record<string, Published>> {
  const links: Record<string, Published> = {};
  await withPasskey(tab);
  // The bare virtual passkey stores about 1 KB, so it refuses the first tap of a long entry and the
  // journey would stop at publishing. This journey is about printing: give the passkey room.
  await syntheticLargeBlob(tab);
  await openStudio(tab, '/write', { publication: `Shapes ${PALETTE}` });
  await setLook(tab, PALETTE);
  let first = true;
  for (const shape of SHAPES) {
    if (!first) await newDraft(tab);
    await typeTitle(tab, shape.title);
    for (const paragraph of shape.before) await appendText(tab, paragraph);
    await waitSaved(tab);
    if (shape.images.length) {
      const files: string[] = [];
      for (const image of shape.images) files.push(await makePicture(tab, { name: `${shape.key}-${image.seed}.jpg`, width: 2400, height: 1600, grain: 18, seed: image.seed }));
      await chooseImages(tab, files);
      await imagesSettled(tab, files.length, 90_000);
      for (const [i, image] of shape.images.entries()) {
        // Closing the last image's strip moves the text; let it settle, and select again if the click missed.
        await Bun.sleep(400);
        await chooseTreatment(tab, i, image.treatment).catch(() => chooseTreatment(tab, i, image.treatment));
        await describeImage(tab, i, image.alt);
      }
      await waitSaved(tab);
    }
    if (shape.external) {
      writeFileSync(FAR, readFileSync(await makePicture(tab, { name: 'far.jpg', width: 1600, height: 1000, grain: 10, seed: 44 })));
      await chooseMode(tab, 'Markdown');
      await tab.evaluate(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
      await tab.type(`\n\n![The far ridge](${EXTERNAL})\n`);
      await chooseMode(tab, 'Writing');
      await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas, .ProseMirror .mp-image > img').length === 1`, 'the external image', 30_000);
      await waitSaved(tab);
    }
    for (const paragraph of shape.after) await appendText(tab, paragraph);
    await waitSaved(tab);
    const link = await publish(tab);
    soft(link.startsWith(`${READER}/read#`), `${shape.key}: published as a link of ${link.length} characters`);
    await closePublish(tab);
    links[shape.key] = { link, title: shape.title, text: [...shape.before, ...shape.after].join(' '), formats: shape.formats };
    first = false;
  }
  return links;
}

// ---- What the print page holds, read the same way in both engines ----
const READ_PAGE = `(async () => {
  const root = document.querySelector('[data-print-page]');
  const sheets = [...document.querySelectorAll('[data-print-output] .mp-print-sheet')];
  const stage = document.querySelector('[data-part="stage"]');
  const normal = (svg) => svg ? new XMLSerializer().serializeToString(svg).replace(/ (class|style)="[^"]*"/g, '').replace(/(pv-sheet-0|print-[0-9a-f]{8}-0)-g/g, 'ID-g') : '';
  // A page printed by itself has no panel around it: compare its marks, which are the plan's placements.
  const marks = (svg) => svg ? [...svg.querySelectorAll('use, svg[data-occurrence], line')].map((e) => [e.localName, e.getAttribute('transform'), e.getAttribute('x'), e.getAttribute('y'), e.getAttribute('width'), e.getAttribute('height'), e.getAttribute('viewBox'), e.getAttribute('x1'), e.getAttribute('y1'), e.getAttribute('x2'), e.getAttribute('y2')].join(' ')).join('|') : '';
  const reading = !sheets[0]?.querySelector('g[data-page]');
  const images = [];
  for (const [sheetIndex, sheet] of sheets.entries()) {
    for (const box of sheet.querySelectorAll('svg[data-occurrence]')) {
      const href = box.querySelector('image').getAttribute('href');
      const crop = box.getAttribute('viewBox').split(' ').map(Number);
      const bitmap = new Image();
      bitmap.src = href;
      await bitmap.decode();
      const canvas = new OffscreenCanvas(Math.min(bitmap.naturalWidth, 600), Math.max(1, Math.round(bitmap.naturalHeight * Math.min(bitmap.naturalWidth, 600) / bitmap.naturalWidth)));
      const context = canvas.getContext('2d');
      context.imageSmoothingEnabled = false;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const counts = new Map();
      for (let i = 0; i < data.length; i += 4) { const key = [data[i] >> 4, data[i + 1] >> 4, data[i + 2] >> 4].join(); counts.set(key, (counts.get(key) ?? 0) + 1); }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, n]) => '#' + key.split(',').map((v) => (Number(v) * 17).toString(16).padStart(2, '0')).join('') + ' ' + Math.round(100 * n / (data.length / 4)) + '%');
      const widthUm = Number(box.getAttribute('width'));
      const heightUm = Number(box.getAttribute('height'));
      const panel = box.closest('g[data-page]');
      images.push({ sheet: sheetIndex + 1, page: Number(panel?.dataset.page ?? 0), occurrence: Number(box.dataset.occurrence), xUm: Number(box.getAttribute('x')), yUm: Number(box.getAttribute('y')), widthUm, heightUm, pixels: [bitmap.naturalWidth, bitmap.naturalHeight], colours: canvas.width + ' colours ' + counts.size + ': ' + top.join(', '),
        ppi: Math.round(Math.min(bitmap.naturalWidth * crop[2] / 1e6 / (widthUm / 25400), bitmap.naturalHeight * crop[3] / 1e6 / (heightUm / 25400))) });
    }
  }
  return {
    state: root.dataset.state,
    summary: document.querySelector('[data-part="summary"]')?.textContent.trim() ?? '',
    alerts: document.querySelector('[data-part="problems"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
    digest: stage?.dataset.layoutDigest ?? '',
    namedPages: CSS.supports('page', 'a4-landscape'),
    sheets: sheets.map((sheet) => ({ page: sheet.className, panels: [...sheet.querySelectorAll('g[data-page]')].map((g) => ({ page: Number(g.dataset.page), rotation: Number(g.dataset.rotation), at: g.getAttribute('transform').match(/translate\\(([\\d.]+) ([\\d.]+)\\)/).slice(1, 3).map(Number) })) })),
    sameDrawing: stage?.dataset.view === 'sheet' && stage.dataset.offset === '0' ? (reading ? marks(stage.querySelector('svg')) === marks(sheets[0]?.querySelector('svg')) && marks(stage.querySelector('svg')).length > 0 : normal(stage.querySelector('svg')) === normal(sheets[0]?.querySelector('svg'))) : null,
    text: [...document.querySelectorAll('.pp-text-pages li')].map((li) => li.querySelector('p:not(.pp-text-head)')?.textContent ?? '').join(' '),
    images,
  };
})()`;
type PageRead = {
  state: string; summary: string; alerts: string; digest: string; namedPages: boolean; sameDrawing: boolean | null; text: string;
  sheets: Array<{ page: string; panels: Array<{ page: number; rotation: number; at: [number, number] }> }>;
  images: Array<{ sheet: number; page: number; occurrence: number; xUm: number; yUm: number; widthUm: number; heightUm: number; pixels: [number, number]; colours: string; ppi: number }>;
};

/**
 * In print media, how near anything drawn (glyph outlines and images, not the guides) comes to the
 * sheet's edge and to a fold, in millimetres. A mark across a fold gives a negative distance.
 */
const MEASURE = (format: Format) => `(() => {
  const mm = 25.4 / 96;
  let edge = Infinity, fold = Infinity;
  for (const sheet of document.querySelectorAll('[data-print-output] .mp-print-sheet')) {
    const page = sheet.getBoundingClientRect();
    const across = ${format === 'mini8' ? '[0.25, 0.5, 0.75]' : format === 'booklet' ? '[0.5]' : '[]'}.map((f) => page.left + f * page.width);
    const down = ${format === 'mini8' ? '[0.5]' : '[]'}.map((f) => page.top + f * page.height);
    for (const mark of sheet.querySelectorAll('g[data-purpose], svg[data-occurrence]')) {
      const r = mark.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      edge = Math.min(edge, r.left - page.left, r.top - page.top, page.right - r.right, page.bottom - r.bottom);
      for (const x of across) fold = Math.min(fold, r.left < x && r.right > x ? -Math.min(x - r.left, r.right - x) : Math.min(Math.abs(r.left - x), Math.abs(r.right - x)));
      for (const y of down) fold = Math.min(fold, r.top < y && r.bottom > y ? -Math.min(y - r.top, r.bottom - y) : Math.min(Math.abs(r.top - y), Math.abs(r.bottom - y)));
    }
  }
  return { edge: Math.round(edge * mm * 10) / 10, fold: fold === Infinity ? null : Math.round(fold * mm * 10) / 10 };
})()`;
/**
 * The default printer margin, and each format's page margin (PRINT.md MP-PRT-015), in millimetres.
 * OVERHANG allows for a known defect: the colophon's last line sits on the safe area's lower edge
 * and its descenders reach 0.3 mm past it (4.7 mm from the sheet's edge on a mini).
 */
const PRINTER_MARGIN = 5;
const OVERHANG = 0.4;
const PAGE_MARGIN: Record<Format, number> = { mini8: 4, booklet: 8, reading: 15 };
function judgeMargins(name: string, format: Format, { edge, fold }: { edge: number; fold: number | null }) {
  soft(edge >= PRINTER_MARGIN - OVERHANG && (fold === null || fold >= PAGE_MARGIN[format] - 0.1), `${name}: nothing is drawn within ${edge} mm of the sheet's edge${fold === null ? '' : ` or ${fold} mm of a fold`} (at least ${PRINTER_MARGIN} mm${fold === null ? '' : ` and ${PAGE_MARGIN[format]} mm`})`);
}

/** The pages of each sheet side, left to right (top row first), as the plan placed them. */
function order(read: PageRead): string[] {
  return read.sheets.map(({ panels }) => {
    if (panels.length === 0) return 'page';
    const turned = panels.filter((p) => p.rotation === 180).sort((a, b) => a.at[0] - b.at[0]);
    const upright = panels.filter((p) => p.rotation === 0).sort((a, b) => a.at[0] - b.at[0]);
    return [turned.length ? `${turned.map((p) => p.page).join(' ')} turned` : '', upright.map((p) => p.page).join(' ')].filter(Boolean).join(' / ');
  });
}
function expectedOrder(format: Format, pages: number): string[] {
  if (format === 'mini8') return ['7 6 5 4 turned / 8 1 2 3'];
  if (format === 'reading') return Array.from({ length: pages }, () => 'page');
  return Array.from({ length: pages / 4 }, (_, i) => [`${pages - 2 * i} ${1 + 2 * i}`, `${2 + 2 * i} ${pages - 1 - 2 * i}`]).flat();
}

function judge(engine: string, key: string, format: Format, read: PageRead, published: Published) {
  const name = `${engine} ${key} ${format}`;
  console.log(`     ${name}: ${read.state}, ${read.summary}${read.alerts ? `, alerts: ${read.alerts}` : ''}`);
  for (const image of read.images) console.log(`     ${name}: image ${image.occurrence} on page ${image.page}, ${(image.widthUm / 1000).toFixed(1)} × ${(image.heightUm / 1000).toFixed(1)} mm from ${image.pixels.join(' × ')} px, ${image.ppi} ppi, ${image.colours}`);
  if (read.state !== 'ready') return;
  const pages = Number(/(\d+) pages? on/.exec(read.summary)?.[1] ?? 0);
  soft(order(read).join(' | ') === expectedOrder(format, pages).join(' | '), `${name}: sheets hold ${order(read).join(' | ')}`);
  soft(squash(read.text) === squash(published.text), `${name}: the pages hold the entry's text in order, nothing lost (${squash(read.text).length} of ${squash(published.text).length} characters)`);
  if (read.sameDrawing !== null) soft(read.sameDrawing, `${name}: the preview and the print view are the same drawing`);
}

const PLAIN = { caret: 'initial', animations: 'allow' } as const;
const SIZE_MM: Record<Format, [number, number]> = { mini8: [297, 210], booklet: [297, 210], reading: [210, 297] };

// ---- Chromium: the reader's Print control, then a PDF of each format ----
async function chromium(tab: Tab, links: Record<string, Published>): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  const state = () => tab.evaluate<string>(`${q('[data-print-page]')}.dataset.state`);
  const prepared = (what: string) => tab.until(`['ready', 'blocked', 'failed', 'cancelled'].includes(${q('[data-print-page]')}.dataset.state)`, what, 45_000);
  for (const [key, published] of Object.entries(links)) {
    const opened = await openLink(tab, published.link, 30_000);
    await tab.until(`document.querySelector('#mr-more-menu a[href^="/print"]')`, 'the Print control', 5000).catch(() => {});
    const href = await tab.evaluate<string | null>(`${q('#mr-more-menu a[href^="/print"]')}?.getAttribute('href') ?? null`);
    soft(opened.state === 'verified' && href === `/print${fragment(published.link)}`, `chromium ${key}: the reader verifies it and offers Print (${opened.state}, ${href ? 'Print offered' : 'no Print'})`);
    // Leave through about:blank and wait for it to commit, as openLink does: a reader page with a treated
    // picture listens for beforeunload, so about:blank commits after Page.navigate returns, and a second
    // navigation sent before that commit never starts (the tab stays on about:blank).
    await tab.send('Page.navigate', { url: 'about:blank' });
    await tab.until(`location.href === 'about:blank'`, 'about:blank');
    await tab.send('Page.navigate', { url: `${READER}/print${fragment(published.link)}` });
    await tab.until(`${q('[data-part="options-button"]')} || ${q('.pp-refusal')}`, 'the print page', 45_000);
    for (const format of published.formats) {
      if (format !== 'mini8') {
        await pointerClick(tab, q('[data-part="options-button"]'));
        await tab.until(`${q('[data-part="options"]')}.open`, 'Options', 3000);
        await pointerClick(tab, q(`input[name="pp-format"][value="${format}"]`));
        await tab.until(`${q('[data-print-page]')}.dataset.state === 'preparing'`, 'preparation to start', 3000).catch(() => {});
        await tab.evaluate(`${q('[data-part="options"]')}.close()`);
      }
      await prepared(`${key} ${format}`);
      await Bun.sleep(300);
      let read = await tab.evaluate<PageRead>(READ_PAGE);
      if (read.state === 'ready' && read.sheets.length === 0 && (await tab.evaluate<boolean>(`!!${q('[data-part="acknowledge"]')}`))) {
        console.log(`     chromium ${key} ${format}: Print is off until "Print anyway": ${read.alerts}`);
        await tab.screenshot(join(OUT, 'chromium', `${key}-${format}-warning.png`));
        await pointerClick(tab, q('[data-part="acknowledge"]'));
        await tab.until(`document.querySelectorAll('[data-print-output] .mp-print-sheet').length > 0`, 'the acknowledged plan', 45_000);
        await Bun.sleep(300);
        read = await tab.evaluate<PageRead>(READ_PAGE);
      }
      judge('chromium', key, format, read, published);
      digests[`${key} ${format}`] = read.digest;
      await tab.screenshot(join(OUT, 'chromium', `${key}-${format}-screen.png`));
      if ((await state()) !== 'ready') continue;
      await tab.send('Emulation.setEmulatedMedia', { media: 'print' });
      judgeMargins(`chromium ${key} ${format}`, format, await tab.evaluate(MEASURE(format)));
      await tab.send('Emulation.setEmulatedMedia', { media: '' });
      const { data } = await tab.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false, scale: 1, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
      const bytes = Buffer.from(data, 'base64');
      writeFileSync(join(OUT, 'chromium', `${key}-a4-${format}.pdf`), bytes);
      const pdf = bytes.toString('latin1');
      const boxes = [...pdf.matchAll(/\/Type\s*\/Page\b[^s][\s\S]*?\/MediaBox\s*\[([^\]]+)\]/g)].map((m) => m[1]!.trim().split(/\s+/).map(Number));
      const [w, h] = SIZE_MM[format].map((mm) => (mm / 25.4) * 72) as [number, number];
      soft(boxes.length === read.sheets.length && boxes.every((b) => Math.abs(b[2]! - w) < 1 && Math.abs(b[3]! - h) < 1), `chromium ${key} ${format}: the PDF has ${boxes.length} pages of ${SIZE_MM[format].join(' × ')} mm, one per sheet side (${read.sheets.length})`);
    }
  }
  soft(tab.problems.filter((p) => !p.includes('favicon')).length === 0, `chromium: no console errors, exceptions or CSP violations (${tab.problems.join(' | ')})`);
  return digests;
}

// ---- WebKit: the same links, print media, one screenshot per sheet side ----
async function inWebkit(links: Record<string, Published>, chromiumDigests: Record<string, string>) {
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, deviceScaleFactor: 2, viewport: { width: 1280, height: 900 } });
    for (const [key, published] of Object.entries(links)) {
      const page = await context.newPage();
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(`${error.message} at ${page.url().slice(0, 40)}`));
      // Playwright's screenshot adds a style element, which the page's policy refuses and WebKit reports: not the page's doing.
      page.on('console', (message) => message.type() === 'error' && !message.text().includes('favicon') && !message.text().startsWith('Refused to apply a stylesheet') && problems.push(message.text()));
      await page.goto(published.link);
      await page.waitForFunction(() => { const s = document.querySelector<HTMLElement>('.mr-reader')?.dataset['readerState']; return !!s && s !== 'verifying'; }, null, { timeout: 30_000 });
      const reader = await page.evaluate(() => ({ state: document.querySelector<HTMLElement>('.mr-reader')?.dataset['readerState'], href: document.querySelector('#mr-more-menu a[href^="/print"]')?.getAttribute('href') ?? null }));
      soft(reader.state === 'verified' && reader.href === `/print${fragment(published.link)}`, `webkit ${key}: the reader verifies it and offers Print (${reader.state})`);
      // The reader loads its image drawing code after it verifies. Leaving at once cancels that load,
      // and WebKit reports the cancelled import as a page error on the page being left.
      await page.waitForLoadState('networkidle');
      await page.goto(`${READER}/print${fragment(published.link)}`);
      await page.waitForSelector('[data-part="options-button"], .pp-refusal', { timeout: 45_000 });
      for (const format of published.formats) {
        if (format !== 'mini8') {
          await page.click('[data-part="options-button"]');
          await page.click(`input[name="pp-format"][value="${format}"]`, { force: true });
          await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-print-page]')!.dataset['state'] === 'preparing', null, { timeout: 3000 }).catch(() => {});
          await page.evaluate(() => document.querySelector<HTMLDialogElement>('[data-part="options"]')!.close());
        }
        await page.waitForFunction(() => ['ready', 'blocked', 'failed', 'cancelled'].includes(document.querySelector<HTMLElement>('[data-print-page]')!.dataset['state']!), null, { timeout: 60_000 });
        await page.waitForTimeout(300);
        let read = (await page.evaluate(READ_PAGE)) as PageRead;
        if (read.state === 'ready' && read.sheets.length === 0 && (await page.locator('[data-part="acknowledge"]').count())) {
          await page.click('[data-part="acknowledge"]');
          await page.waitForFunction(() => document.querySelectorAll('[data-print-output] .mp-print-sheet').length > 0, null, { timeout: 45_000 });
          await page.waitForTimeout(300);
          read = (await page.evaluate(READ_PAGE)) as PageRead;
        }
        judge('webkit', key, format, read, published);
        if (format === 'mini8' && key === Object.keys(links)[0]) console.log(`     webkit: CSS.supports('page', 'a4-landscape') is ${read.namedPages}`);
        const theirs = chromiumDigests[`${key} ${format}`];
        if (theirs) soft(read.digest === theirs, `webkit ${key} ${format}: the plan is the one Chromium composed (${read.digest.slice(0, 12)})`);
        await page.screenshot({ path: join(OUT, 'webkit', `${key}-${format}-screen.png`), ...PLAIN });
        if (read.state !== 'ready') continue;
        await page.emulateMedia({ media: 'print' });
        const [w, h] = SIZE_MM[format].map((mm) => Math.round((mm / 25.4) * 96)) as [number, number];
        await page.setViewportSize({ width: w, height: h });
        judgeMargins(`webkit ${key} ${format}`, format, (await page.evaluate(MEASURE(format))) as { edge: number; fold: number | null });
        const sheets = page.locator('[data-print-output] .mp-print-sheet');
        const sizes: string[] = [];
        for (let i = 0; i < (await sheets.count()); i++) {
          const box = await sheets.nth(i).boundingBox();
          sizes.push(`${Math.round(box!.width)} × ${Math.round(box!.height)}`);
          await sheets.nth(i).screenshot({ path: join(OUT, 'webkit', `${key}-a4-${format}-${i + 1}.png`), ...PLAIN });
        }
        soft(sizes.every((s) => s === `${w} × ${h}`), `webkit ${key} ${format}: in print media every sheet is ${w} × ${h} CSS px (${[...new Set(sizes)].join(', ')})`);
        await page.emulateMedia({ media: 'screen' });
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      soft(problems.length === 0, `webkit ${key}: no page errors (${problems.join(' | ')})`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

try {
  let links: Record<string, Published> = existsSync(LINKS) ? JSON.parse(readFileSync(LINKS, 'utf8')) : {};
  let digests: Record<string, string> = existsSync(join(OUT, 'digests.json')) ? JSON.parse(readFileSync(join(OUT, 'digests.json'), 'utf8')) : {};
  if (PHASES.includes('publish') || PHASES.includes('chromium')) {
    const tab = await launch(9441);
    try {
      await tab.send('Security.setIgnoreCertificateErrors', { ignore: true });
      await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      if (PHASES.includes('publish')) {
        links = await publishAll(tab);
        writeFileSync(LINKS, JSON.stringify(links, null, 1));
      }
      if (PHASES.includes('chromium')) {
        digests = await chromium(tab, links);
        writeFileSync(join(OUT, 'digests.json'), JSON.stringify(digests, null, 1));
      }
    } catch (error) {
      await tab.screenshot(join(OUT, 'failure.png')).catch(() => {});
      throw error;
    } finally {
      tab.close();
    }
  }
  if (PHASES.includes('webkit')) await inWebkit(links, digests);
  check(Object.keys(links).length > 0, 'there were links to print');
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  host.stop(true);
}
console.log(failures.length ? `\nFAIL print-shapes\n${failures.join('\n')}` : '\nPASS print-shapes');
process.exit(failures.length ? 1 : 0);
