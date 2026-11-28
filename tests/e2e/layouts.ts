// The eight layouts of the reader on their declared grid (factory/research/themes.md "Layout quality"),
// measured on the real reader page in headless Chromium against the owner's preview.
//
//   publish  One passkey, one publication. For each layout the publication's look is set over Studio's
//            page bridge (publication.update) and three entries are published: short (about 30 words),
//            medium (about 210, one treated picture) and long (about 2,100, three treated pictures,
//            headings, lists, a quote, ol, pre and hr (the compiler refuses tables); its title is over 60 characters). The
//            pictures are made once on Studio's writing page (Dots, Pixels, Duotone) and attached to
//            each entry. Links go to tests/e2e/out/layouts/links.json.
//   measure  Each saved link in the reader at 320×700, 390×844, 768×1024, 1280×800 and 1600×900:
//            the sheet is drawn in the look it was published in, Fraunces is loaded where the look
//            uses it, and the grid judgement of tests/e2e/layout-grid.ts holds; no sideways overflow,
//            console error or CSP violation. A screenshot per layout, sample and width (whole page for
//            short and medium; the top and the end for long) in tests/e2e/out/layouts/chromium.
//   display  The reader's Display set to the other scheme, then also to more contrast, for cover, card,
//            chapbook, column, broadsheet and letter at 390 and 1280: the sheet's scheme and --pub-bg
//            change, and the number, a link and cover's title reach 4.5:1 against what is painted behind
//            them. Screenshots in tests/e2e/out/layouts/display.
//   scale    The reader's text size at 200%, for the medium and long entry of every layout at 320, 390
//            and 1280: the same grid judgement at a body size of 36 px, no sideways overflow, and
//            broadsheet and margin in their one-column form at 1280. Screenshots in .../scale.
//   media    The system's own settings, emulated: more contrast and forced colours, for cover, card and
//            chapbook at 390. The number, a link and cover's title reach 4.5:1; with more contrast the
//            accent is the text colour; with forced colours the cover block has an edge. .../media.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts; the
// bridge's confirm before each signature is answered over CDP. Test-only evidence, never a real passkey
// ceremony, device or provider.
//
//   CDP_PORT_OFFSET=1570 CHROME_PATH=... bun tests/e2e/layouts.ts [publish] [measure] [display] [scale] [media]
// With no phase named it runs all three; measure and display read the links publish saved.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { acceptDialogs, call, commit, projectOf } from './bridge';
import { judge, MEASURE, type Measured } from './layout-grid';
import { LINKS, LOOKS, OUT, productMoved, readLinks, servedCommit, stitched, uncommitted, type Saved } from './layout-run';
import { PICTURES, sampleMarkdown, TITLES, words, type SampleName } from './layout-samples';
import { syntheticLargeBlob } from './large-blob';
import { chooseImages, chooseTreatment, imagesSettled, makePicture, writingImages } from './pictures';
import { openLink, useControl } from './reader';
import * as S from './studio';

process.env['CDP_PORT_OFFSET'] ??= '1570';
const phases = process.argv.slice(2);
const runs = (phase: string) => phases.length === 0 || phases.includes(phase);
const served = servedCommit();
console.log(`preview serves ${served}; reader files not at that commit in the checkout: ${uncommitted().join(', ') || 'none'}`);
console.log('evidence: Chromium virtual authenticator with the synthetic large blob (test-only, not a real passkey)');

/** The pictures, made once on Studio's writing page so they are the product's own treatments. */
async function makePictures(tab: Tab, projectId: string): Promise<{ records: unknown[]; hashes: string[]; kinds: string[] }> {
  await S.writeDraft(tab, { title: 'Pictures for the layouts', body: 'Three pictures.' });
  const paths = [];
  for (const [i, [w, h]] of [[2400, 1600], [1600, 1200], [1200, 1600]].entries()) paths.push(await makePicture(tab, { name: `layout-${i}.jpg`, width: w!, height: h!, seed: 11 + i }));
  await chooseImages(tab, paths);
  await imagesSettled(tab, 3, 120_000);
  await chooseTreatment(tab, 1, 'Pixels');
  await chooseTreatment(tab, 2, 'Duotone');
  await S.waitSaved(tab, 30_000).catch(() => {});
  await tab.until(`document.querySelector('main.mp-page[data-save]')?.dataset.save === 'Saved'`, 'the pictures draft to save', 30_000);
  const kinds = (await writingImages(tab)).map((i) => i.kind);
  const draftId = await tab.evaluate<string>(`new URL(location.href).searchParams.get('draft')`);
  const { draft } = await call(tab, 'draft.read', { projectId, draftId });
  const hashes = [...draft.markdown.matchAll(/asset:([A-Za-z0-9_-]+)/g)].map((m: RegExpMatchArray) => m[1]!);
  S.check(hashes.length === 3, `three treated pictures made on the writing page: ${kinds.join(', ')}`);
  const records = [];
  for (const assetHash of hashes) records.push((await call(tab, 'asset.read', { projectId, assetHash })).asset);
  return { records, hashes, kinds };
}

/** One entry over the bridge: draft.create, asset.attach for each picture, edition.prepare, edition.publish approved in Studio's review. */
async function publish(tab: Tab, projectId: string, publicationId: string, title: string, markdown: string, pictures: { records: unknown[]; hashes: string[] }, count: number) {
  const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  let { draft } = await call(tab, 'draft.create', { projectId, publicationId, expectedRevision: revision, title, markdown: count ? '' : markdown });
  for (let i = 0; i < count; i++) ({ draft } = await call(tab, 'asset.attach', { projectId, draftId: draft.id, expectedRevision: draft.revision, asset: pictures.records[i], alt: `Picture ${i + 1}`, markdown }));
  const prepared = await call(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  if (prepared.state === 'blocked') throw new Error(`FAIL ${title} is blocked: ${JSON.stringify(prepared.diagnostics)}`);
  const result = await commit(tab, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId });
  return result.url as string;
}

if (runs('publish')) {
  const tab = await launch(9570);
  let stop = () => {};
  try {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await S.withPasskey(tab);
    await syntheticLargeBlob(tab);
    stop = await acceptDialogs(9570);
    S.check((await S.openStudio(tab, '/write', { publication: 'Ferry Notes' })) === 'writing', 'a passkey made at the gate (virtual authenticator) and the publication named');
    const projectId = await projectOf(tab);
    const pictures = await makePictures(tab, projectId);
    const publicationId = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].publicationId as string;
    const saved: Saved[] = [];
    for (const look of LOOKS) {
      // publication.update guards the publication's own settings revision.
      const item = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0];
      const revision = item.settingsRevision ?? item.publication?.settingsRevision;
      if (typeof revision !== 'number') throw new Error(`FAIL no settings revision in ${JSON.stringify(item).slice(0, 600)}`);
      const branding = { version: 1, palette: look.palette, typeface: look.typeface, layout: look.layout, accent: look.accent, publisherMark: look.publisherMark };
      await call(tab, 'publication.update', { projectId, publicationId, expectedRevision: revision, title: look.name, description: look.description, branding });
      for (const sample of ['short', 'medium', 'long'] as SampleName[]) {
        const markdown = sampleMarkdown(sample, pictures.hashes);
        const url = await publish(tab, projectId, publicationId, TITLES[sample], markdown, pictures, PICTURES[sample]);
        saved.push({ layout: look.layout, sample, title: TITLES[sample], words: words(markdown), pictures: PICTURES[sample], url, look });
        console.log(`ok   ${look.layout} ${sample}: ${words(markdown)} words, ${PICTURES[sample]} pictures, link of ${url.length} characters`);
      }
    }
    writeFileSync(LINKS, JSON.stringify({ commit: served, pictures: pictures.kinds, links: saved }, null, 2));
    S.check(tab.problems.length === 0, `no console errors in Studio${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
  } finally {
    stop();
    tab.close();
  }
}

const WINDOWS = [[320, 700], [390, 844], [768, 1024], [1280, 800], [1600, 900]] as const;

/** Opens a saved link at a window size and waits for its type and its pictures. */
async function openAt(tab: Tab, link: Saved, width: number, height: number) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const opened = await openLink(tab, link.url, 30_000);
  if (opened.state !== 'verified') throw new Error(`FAIL ${link.layout} ${link.sample}: the reader says ${opened.state}: ${opened.status}`);
  await tab.until(`document.fonts.status === 'loaded'`, 'fonts');
  await tab.until(`[...document.querySelectorAll('.mp-pub-body canvas.mp-treated')].length === ${link.pictures} && [...document.querySelectorAll('.mp-pub-body canvas.mp-treated')].every((c) => c.width > 0 && c.getBoundingClientRect().width > 0)`, 'the pictures drawn', 20_000);
  // A dithered canvas gets its whole-pixel width through the CSSOM after it is drawn: wait until nothing moves.
  await Bun.sleep(600);
  let last = '';
  for (let i = 0; i < 40; i++) {
    const now = await tab.evaluate<string>(`JSON.stringify([...document.querySelectorAll('.mp-pub-body canvas, .mp-pub-title')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.width, r.height]; }))`);
    if (now === last) break;
    last = now;
    await Bun.sleep(250);
  }
}

/** The whole page (or its top and end for a long entry), a window at a time. */
async function shoot(tab: Tab, name: string, long: boolean, height: number) {
  const total = await tab.evaluate<number>('document.documentElement.scrollHeight');
  const capture = async (y: number, path: string) => {
    await tab.evaluate(`scrollTo(0, ${y})`);
    await Bun.sleep(150);
    await tab.screenshot(path);
  };
  const dir = join(OUT, 'chromium');
  if (!long) return stitched(capture, 0, total, height, join(dir, `${name}.png`));
  await stitched(capture, 0, Math.min(total, 2 * height), height, join(dir, `${name}-top.png`));
  const end = Math.max(0, total - Math.max(height, 900));
  await stitched(capture, end, total, height, join(dir, `${name}-end.png`));
  await tab.evaluate('scrollTo(0, 0)');
}

if (runs('measure')) {
  mkdirSync(join(OUT, 'chromium'), { recursive: true });
  const { links } = readLinks();
  const tab = await launch(9571);
  const results: Array<{ layout: string; sample: string; width: number; fails: string[]; cpl: number | null; titleSize: number }> = [];
  try {
    for (const link of links) for (const [width, height] of WINDOWS) {
      const name = `${link.layout}-${link.sample}-${width}`;
      const before = tab.problems.length;
      await openAt(tab, link, width, height);
      const m = await tab.evaluate<Measured>(MEASURE);
      const fails = judge(link.layout, m, link.words < 120);
      if (m.typeface !== link.look.typeface || (m.palette !== link.look.palette && !(m.palette === 'own' && link.look.palette.startsWith('#')))) fails.push(`look drawn ${m.typeface}/${m.palette}, published ${link.look.typeface}/${link.look.palette}`);
      if (Math.abs(m.F - 18) > 0.01) fails.push(`body size ${m.F}, declared 18`);
      if ((m.titleAttr === 'long') !== (link.title.length > 60)) fails.push(`data-title is ${m.titleAttr}, the title has ${link.title.length} characters`);
      if (['display', 'book'].includes(m.typeface) && !m.fraunces) fails.push('Fraunces Variable is not loaded: the heading face fell back');
      if (m.scrolls.length) fails.push(`scrolls inside: ${m.scrolls.join(', ')}`);
      const problems = tab.problems.slice(before);
      if (problems.length) fails.push(`console: ${problems.join(' | ')}`);
      results.push({ layout: link.layout, sample: link.sample, width, fails, cpl: m.cpl, titleSize: m.titleSize });
      console.log(`${fails.length ? 'FAIL' : 'ok  '} ${name} W=${m.W} cpl=${m.cpl ?? '-'} title=${m.titleSize.toFixed(1)}px${fails.length ? `: ${fails.join('; ')}` : ''}`);
      await shoot(tab, name, link.sample === 'long', height);
    }
  } finally {
    tab.close();
  }
  // A title over 60 characters is set at three quarters of the size the layout gives a usual title at the same width.
  // Letter is the declared exception: its title is a subject line, already small, and a long one keeps that size.
  for (const r of results.filter((x) => x.sample === 'long')) {
    const usual = results.find((x) => x.layout === r.layout && x.width === r.width && x.sample === 'medium');
    const declared = r.layout === 'letter' ? 1 : 0.75;
    if (!usual || Math.abs(r.titleSize / usual.titleSize - declared) <= 0.01) continue;
    const fault = `the long title is ${(r.titleSize / usual.titleSize).toFixed(3)} of the usual title's size, declared ${declared}`;
    r.fails.push(fault);
    console.log(`FAIL ${r.layout}-long-${r.width}: ${fault}`);
  }
  writeFileSync(join(OUT, 'chromium.json'), JSON.stringify({ commit: served, results }, null, 2));
  const failed = results.filter((r) => r.fails.length).length;
  const moved = productMoved(served);
  console.log(`chromium: ${results.length} sheets measured, ${failed} failed, against ${served}${moved ? `; ${moved}: rerun` : ''}`);
  if (moved) process.exitCode = 2;
  else if (failed) process.exitCode = 1;
}

/** WCAG 2 contrast of two computed colours (rgb() or color(srgb …)). */
function contrast(a: string, b: string) {
  const parse = (c: string) => {
    const srgb = c.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
    return srgb ? srgb.slice(1, 4).map((v) => Number(v) * 255) : c.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  };
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [lum(parse(a)), lum(parse(b))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

type Colours = { theme: string; pubBg: string; number: [string, string]; link: [string, string] | null; block: [string, string] | null };
/** The sheet's scheme and ground, and each colour checked against the background actually painted behind it. */
const colours = (tab: Tab) =>
  tab.evaluate<Colours>(`(() => {
    const pub = document.querySelector('article.mp-pub.mr-sheet');
    const painted = (el) => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (!/rgba\\(.*, 0\\)$|transparent/.test(bg)) return bg; } return 'rgb(255, 255, 255)'; };
    const pair = (el) => (el ? [getComputedStyle(el).color, painted(el)] : null);
    const cover = pub.dataset.layout === 'cover' ? document.querySelector('.mp-pub-title') : null;
    return { theme: pub.dataset.theme, pubBg: getComputedStyle(pub).getPropertyValue('--pub-bg').trim(), number: pair(document.querySelector('.mp-pub-number')), link: pair(document.querySelector('.mp-pub-body a')), block: pair(cover) };
  })()`);

/** Opens Display from the reader's controls, sets one choice by a pointer click, and closes it. */
async function display(tab: Tab, choice: string) {
  await useControl(tab, 'Display');
  await tab.until(`document.querySelector('dialog.mr-prefs')?.open`, 'Display');
  await S.pointerClick(tab, `document.querySelector('dialog.mr-prefs ${choice}')`);
  await Bun.sleep(300);
  await S.pointerClick(tab, `document.querySelector('dialog.mr-prefs .mp-dialog-close')`);
  await tab.until(`!document.querySelector('dialog.mr-prefs')?.open`, 'Display to close');
  await Bun.sleep(400);
}

if (runs('display')) {
  mkdirSync(join(OUT, 'display'), { recursive: true });
  const { links } = readLinks();
  const tab = await launch(9573);
  let failed = 0;
  let checked = 0;
  try {
    for (const layout of ['cover', 'card', 'chapbook', 'column', 'broadsheet', 'letter']) for (const [width, height] of [[390, 844], [1280, 800]] as const) {
      const link = links.find((l) => l.layout === layout && l.sample === 'medium')!;
      await openAt(tab, link, width, height);
      const own = await colours(tab);
      const other = own.theme === 'light' ? 'dark' : 'light';
      const states: Array<[string, string]> = [[`input[name="mr-color-mode"][value="${other}"]`, other], ['label.mp-check:not(:has([type="radio"])) input[type="checkbox"]', `${other}-contrast`]];
      for (const [choice, label] of states) {
        const before = tab.problems.length;
        await display(tab, choice);
        const c = await colours(tab);
        const fails: string[] = [];
        if (c.theme !== other) fails.push(`data-theme ${c.theme}, asked for ${other}`);
        if (c.pubBg === own.pubBg) fails.push(`--pub-bg stayed ${c.pubBg}`);
        const ratio = (pair: [string, string] | null, what: string) => {
          if (!pair) return;
          const r = contrast(pair[0], pair[1]);
          if (r < 4.5) fails.push(`${what} ${pair[0]} on ${pair[1]}: ${r.toFixed(2)}:1, declared 4.5:1`);
          return r.toFixed(2);
        };
        const n = ratio(c.number, 'number');
        const l = ratio(c.link, 'link');
        const b = ratio(c.block, 'cover block text');
        if (tab.problems.length > before) fails.push(`console: ${tab.problems.slice(before).join(' | ')}`);
        checked++;
        if (fails.length) failed++;
        console.log(`${fails.length ? 'FAIL' : 'ok  '} display ${layout}-${width} ${label}: ${own.theme} ${own.pubBg} -> ${c.theme} ${c.pubBg}; number ${n}:1, link ${l}:1${b ? `, cover block ${b}:1` : ''}${fails.length ? `: ${fails.join('; ')}` : ''}`);
        await tab.screenshot(join(OUT, 'display', `${layout}-${width}-${label}.png`));
      }
      await useControl(tab, 'Display');
      await tab.until(`document.querySelector('dialog.mr-prefs')?.open`, 'Display');
      await S.pointerClick(tab, `[...document.querySelectorAll('dialog.mr-prefs button')].find((b) => b.textContent.trim() === 'Reset')`);
      await S.pointerClick(tab, `document.querySelector('dialog.mr-prefs .mp-dialog-close')`);
    }
  } finally {
    tab.close();
  }
  const moved = productMoved(served);
  console.log(`display: ${checked} states checked, ${failed} failed, against ${served}${moved ? `; ${moved}: rerun` : ''}`);
  if (moved) process.exitCode = 2;
  else if (failed) process.exitCode = 1;
}

// The reader's text size at 200%. The sheet's lengths are in rem and its switches in em of the sheet so that
// this works: the grid is judged again at a body size of 36 px, nothing may scroll sideways on a phone, and at
// 1280 broadsheet and margin must be in their one-column form (64 em and 48 em are 2304 and 1728 px there).
if (runs('scale')) {
  mkdirSync(join(OUT, 'scale'), { recursive: true });
  const { links } = readLinks();
  const tab = await launch(9575);
  let failed = 0;
  let checked = 0;
  try {
    // The reader's own stored preference (packages/reader/src/preferences.ts), set before each page's scripts run.
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('manifest.display', JSON.stringify({ textScale: 200, colorMode: 'publication', contrast: 'normal' })); } catch {}` });
    for (const link of links.filter((l) => l.sample !== 'short')) for (const [width, height] of [[320, 700], [390, 844], [1280, 800]] as const) {
      const name = `${link.layout}-${link.sample}-${width}`;
      const before = tab.problems.length;
      await openAt(tab, link, width, height);
      const m = await tab.evaluate<Measured>(MEASURE);
      const fails = judge(link.layout, m, link.words < 120);
      if (Math.abs(m.F - 36) > 0.01) fails.push(`body size ${m.F}, declared 36 at 200%`);
      if (width === 1280 && (link.layout === 'broadsheet' || link.layout === 'margin')) {
        const form = await tab.evaluate<{ columns: string; grid: string }>(`(() => { const run = document.querySelector('.mp-pub-run'); const head = document.querySelector('.mp-pub-head'); return { columns: run ? getComputedStyle(run).columnCount : 'auto', grid: getComputedStyle(head).display }; })()`);
        if (link.layout === 'broadsheet' && form.columns !== 'auto') fails.push(`broadsheet is in ${form.columns} columns at 200%, declared one`);
        if (link.layout === 'margin' && form.grid === 'grid') fails.push('margin has its margin column at 200%, declared one column');
      }
      const problems = tab.problems.slice(before);
      if (problems.length) fails.push(`console: ${problems.join(' | ')}`);
      checked++;
      if (fails.length) failed++;
      console.log(`${fails.length ? 'FAIL' : 'ok  '} scale ${name} W=${m.W} F=${m.F} cpl=${m.cpl ?? '-'} title=${m.titleSize.toFixed(1)}px${fails.length ? `: ${fails.join('; ')}` : ''}`);
      await tab.screenshot(join(OUT, 'scale', `${name}.png`));
    }
  } finally {
    tab.close();
  }
  const moved = productMoved(served);
  console.log(`scale: ${checked} sheets at 200% text size, ${failed} failed, against ${served}${moved ? `; ${moved}: rerun` : ''}`);
  if (moved) process.exitCode = 2;
  else if (failed) process.exitCode = 1;
}

// The system's own settings, which the stylesheet answers with rules of its own: more contrast, and forced colours.
// In both, the number, a link and the cover block's text must read at 4.5:1 on what is painted behind them; with
// more contrast the accent is the text colour; with forced colours the cover block, which has no fill, has an edge.
if (runs('media')) {
  mkdirSync(join(OUT, 'media'), { recursive: true });
  const { links } = readLinks();
  const tab = await launch(9577);
  let failed = 0;
  let checked = 0;
  try {
    for (const [feature, value] of [['prefers-contrast', 'more'], ['forced-colors', 'active']] as const) {
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: feature, value }] });
      for (const layout of ['cover', 'card', 'chapbook']) {
        const link = links.find((l) => l.layout === layout && l.sample === 'medium')!;
        const before = tab.problems.length;
        await openAt(tab, link, 390, 844);
        const c = await colours(tab);
        const fails: string[] = [];
        for (const [what, pair] of [['number', c.number], ['link', c.link], ['cover block text', c.block]] as const) {
          if (!pair) continue;
          const r = contrast(pair[0], pair[1]);
          if (r < 4.5) fails.push(`${what} ${pair[0]} on ${pair[1]}: ${r.toFixed(2)}:1, declared 4.5:1`);
        }
        const tokens = await tab.evaluate<{ accent: string; fg: string; edge: string }>(`(() => { const pub = document.querySelector('article.mp-pub.mr-sheet'); const s = getComputedStyle(pub); const resolve = (name) => { const probe = document.createElement('span'); probe.style.setProperty('color', 'var(' + name + ')'); pub.appendChild(probe); const v = getComputedStyle(probe).color; probe.remove(); return v; }; return { accent: resolve('--pub-accent'), fg: resolve('--pub-fg'), edge: getComputedStyle(document.querySelector('.mp-pub-head')).borderBottomWidth }; })()`);
        if (feature === 'prefers-contrast' && tokens.accent !== tokens.fg) fails.push(`with more contrast the accent is ${tokens.accent}, the text colour is ${tokens.fg}`);
        if (feature === 'forced-colors' && layout === 'cover' && parseFloat(tokens.edge) < 1) fails.push(`with forced colours the cover block has no edge (border-bottom ${tokens.edge})`);
        if (tab.problems.length > before) fails.push(`console: ${tab.problems.slice(before).join(' | ')}`);
        checked++;
        if (fails.length) failed++;
        console.log(`${fails.length ? 'FAIL' : 'ok  '} media ${feature}: ${value} ${layout}-390: number ${c.number ? contrast(c.number[0], c.number[1]).toFixed(2) : '-'}:1, link ${c.link ? contrast(c.link[0], c.link[1]).toFixed(2) : '-'}:1${c.block ? `, cover block ${contrast(c.block[0], c.block[1]).toFixed(2)}:1` : ''}${fails.length ? `: ${fails.join('; ')}` : ''}`);
        await tab.screenshot(join(OUT, 'media', `${layout}-${feature}.png`));
      }
    }
    await tab.send('Emulation.setEmulatedMedia', { features: [] });
  } finally {
    tab.close();
  }
  const moved = productMoved(served);
  console.log(`media: ${checked} states checked, ${failed} failed, against ${served}${moved ? `; ${moved}: rerun` : ''}`);
  if (moved) process.exitCode = 2;
  else if (failed) process.exitCode = 1;
}
