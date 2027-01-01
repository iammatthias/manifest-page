// The signing gate (DESIGN 29.3 item 9, apps/web/src/studio/shown.ts) in Chromium and in Playwright's
// macOS WebKit build (not an iPhone). Studio makes no passkey prompt for a head unless the lines that
// say what it covers are on the screen; a gate that wrongly refuses would stop every publish. This
// runs the real predicate and the real door (`shownFor`, `sign`) against the real Covers.svelte on
// each surface's markup, with the brand's stylesheets, at 320, 390 and 1280 px, with ordinary, long,
// emoji, combining and right-to-left names, and once more with Element.checkVisibility removed (a
// browser without it). Every honest case must be answered true while a person can see the lines,
// judged from boxes, glyph rectangles and hit-testing, none of which the gate uses. Every case
// where the lines are not this ceremony's, or take up no room, must be answered false.
//
// The ceremony is constructed (SYNTHETIC) and the browser's get() is a counter: nothing is signed,
// and this says nothing about a passkey provider.
//
//   CHROME_PATH=... bun tests/e2e/shown.ts      ENGINES=chromium,webkit   SHOWN_PORT=8934   SHOTS=dir
// Needs `bunx playwright@1.56.1 install webkit` once.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit, type Page } from 'playwright';
import type { Gate, StateName, SurfaceName, Tamper } from './shown/page';

const PORT = Number(process.env['SHOWN_PORT'] ?? 8934);
const ENGINES = (process.env['ENGINES'] ?? 'chromium,webkit').split(',');
const SHOTS = process.env['SHOTS'];
const root = new URL('../..', import.meta.url).pathname;
const web = join(root, 'apps/web');
const dir = mkdtempSync(join(tmpdir(), 'shown-'));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// ---- The page: one bundle, so Covers.svelte and the calls here share one shown.ts ----

const fromWeb = createRequire(join(web, 'package.json'));
const { compile } = fromWeb('svelte/compiler') as typeof import('svelte/compiler');
const sveltePackage = JSON.parse(readFileSync(join(web, 'node_modules/svelte/package.json'), 'utf8')) as { exports: Record<string, string | Record<string, string>> };
/** `svelte` and its subpaths, as a browser build resolves them, for the page that sits outside apps/web. */
function svelteFile(specifier: string): string {
  const entry = sveltePackage.exports[specifier === 'svelte' ? '.' : `./${specifier.slice('svelte/'.length)}`];
  const file = typeof entry === 'string' ? entry : (entry?.['browser'] ?? entry?.['default']);
  if (!file) throw new Error(`svelte does not export ${specifier}`);
  // The real path, so svelte's own imports resolve beside it.
  return realpathSync(join(web, 'node_modules/svelte', file));
}

const built = await Bun.build({
  entrypoints: [join(root, 'tests/e2e/shown/page.ts'), join(root, 'tests/e2e/shown/page.css')],
  outdir: dir,
  target: 'browser',
  format: 'esm',
  naming: '[name].[ext]',
  plugins: [
    {
      name: 'svelte',
      setup(build) {
        build.onResolve({ filter: /^svelte(\/|$)/ }, (args) => ({ path: svelteFile(args.path) }));
        build.onLoad({ filter: /\.svelte$/ }, async (args) => ({ contents: compile(await Bun.file(args.path).text(), { filename: args.path, generate: 'client', css: 'injected' }).js.code, loader: 'js' }));
      },
    },
  ],
});
if (!built.success) throw new Error(built.logs.join('\n'));

const HTML = '<!doctype html><html lang="en" data-surface="studio"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/page.css"><body class="mp-app"><script type="module" src="/page.js"></script>';
const server = Bun.serve({
  port: PORT,
  fetch(request) {
    const path = new URL(request.url).pathname.slice(1);
    if (path === '') return new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    try {
      return new Response(readFileSync(join(dir, path)), { headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  },
});

// ---- The cases ----

const TITLES: Record<string, string> = {
  ordinary: 'Field Notes',
  // The longest name the field takes.
  long: 'An unreasonably long name for a small publication about rivers, paths, weather, bread, and '.repeat(2).slice(0, 160),
  unbroken: 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen'.repeat(2),
  emoji: 'Zine 👩🏽‍🚀🏳️‍🌈 №1',
  // Decomposed letters, a non-breaking space, a soft hyphen and a zero-width joiner, kept as typed.
  combining: 'Café déjà vu soft­hyphen a‍b',
  rtl: 'مجلة النهر “1”',
  // A direction mark at each end, and spaces around the name.
  marks: '‏  יומן השדה ‎',
  quoted: '“Quoted” and "plain"',
};
const SURFACES: SurfaceName[] = ['publish', 'settings', 'bridge-sign', 'bridge-publish', 'delete', 'home-save', 'home-row', 'home-share'];
const STATES: StateName[] = ['plain', 'whole', 'planted', 'many'];
const LAYOUTS = ['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter'];
const REFUSED: Tamper[] = ['other-ceremony', 'unmounted', 'closed', 'line-edited', 'line-detached', 'line-display-none', 'ancestor-display-none', 'details-closed', 'named-changed', 'named-removed', 'marked-shrunk'];
const NOT_LOOKED_AT: Tamper[] = ['opacity-0', 'visibility-hidden', 'scrolled-out', 'covered'];
/** Changes that take the whole surface off the screen. */
const HIDES: Tamper[] = ['closed', 'ancestor-display-none', 'details-closed'];
const SIZES = [[320, 700], [390, 844], [1280, 900]] as const;

const failures: string[] = [];
const counts = { honest: 0, refused: 0, notLookedAt: 0, ownName: 0 };
const fail = (label: string) => {
  failures.push(label);
  console.log(`FAIL ${label}`);
};
/** What each engine answered for the cases the gate does not look at, to compare the engines. */
const unseen = new Map<string, boolean>();
const outOfView = new Set<string>();

/** The page's own `gate` (tests/e2e/shown/page.ts). */
declare const globalThis: { gate: Gate; ready?: boolean };

async function honest(page: Page, where: string, surface: SurfaceName, state: StateName, title: string, layout = 'column') {
  const label = `${where} ${surface}/${state}/${title}${layout === 'column' ? '' : `/${layout}`}`;
  const result = await page.evaluate(([s, st, t, l]) => globalThis.gate.show(s, st, t, l), [surface, state, TITLES[title]!, layout] as const);
  counts.honest++;
  if (!result.atOnce) fail(`${label}: refused before the first frame`);
  if (!result.shown) fail(`${label}: refused`);
  if (!result.asked) fail(`${label}: the door made no prompt`);
  if (result.drawn.name !== result.expected.name || result.drawn.also !== result.expected.also) fail(`${label}: drew ${JSON.stringify(result.drawn)}, the ceremony's lines are ${JSON.stringify(result.expected)}`);
  for (const [part, line] of Object.entries(result.seen)) {
    if (line === null) continue;
    if (!line.visible) fail(`${label}: the ${part} line cannot be seen (${JSON.stringify(line)})`);
    if (!line.inViewAsDrawn) outOfView.add(`${surface}/${state}/${title} ${part} at ${where.split(' ').slice(1).join(' ')}`);
  }
  if (result.overflow) fail(`${label}: sideways overflow`);
  return label;
}

async function run(engine: string) {
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch(process.env['CHROME_PATH'] ? { executablePath: process.env['CHROME_PATH'] } : {});
  try {
    for (const without of [false, true]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.on('pageerror', (error) => fail(`${engine}: page error: ${error.message}`));
      await page.goto(`http://localhost:${PORT}/`);
      await page.waitForFunction(() => globalThis.ready === true);
      if (!(await page.evaluate(() => globalThis.gate.has()))) fail(`${engine}: Element.checkVisibility is missing in this build`);
      if (without && (await page.evaluate(() => globalThis.gate.withoutCheckVisibility())) !== 'undefined') fail(`${engine}: checkVisibility could not be removed`);
      const branch = without ? 'getClientRects' : 'checkVisibility';

      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        const where = `${engine} ${branch} ${width}`;
        for (const surface of SURFACES) for (const state of STATES) for (const title of Object.keys(TITLES)) await honest(page, where, surface, state, title);
        // The card names the publication in every layout: where the name line is left out, the name itself must be seen.
        for (const layout of LAYOUTS.slice(1)) for (const title of ['ordinary', 'long', 'rtl']) await honest(page, where, 'publish', 'whole', title, layout);

        if (SHOTS && !without)
          for (const [surface, state, title] of [['publish', 'planted', 'long'], ['publish', 'whole', 'rtl'], ['home-row', 'planted', 'emoji'], ['delete', 'planted', 'long'], ['settings', 'whole', 'marks'], ['bridge-sign', 'many', 'combining']] as const) {
            await honest(page, where, surface, state, title);
            await page.screenshot({ path: join(SHOTS, `${engine}-${surface}-${state}-${title}-${width}.png`) });
          }

        for (const surface of SURFACES)
          for (const state of ['planted', 'plain'] as const)
            for (const kind of [...REFUSED, ...NOT_LOOKED_AT]) {
              await honest(page, where, surface, state, 'ordinary');
              const after = await page.evaluate((k) => globalThis.gate.tamper(k), kind);
              if (after === null) continue;
              const label = `${where} ${surface}/${state} ${kind}`;
              if (after.shown !== after.asked) fail(`${label}: the predicate says ${after.shown} and the door ${after.asked ? 'made a prompt' : 'made none'}`);
              if (HIDES.includes(kind) && after.lines === 0) {
                // No line was needed: the surface's own name is all that says what is signed, and the gate does not look at that element.
                counts.ownName++;
                unseen.set(`${engine} ${branch} own-name-hidden`, (unseen.get(`${engine} ${branch} own-name-hidden`) ?? true) && after.shown);
              } else if (kind === 'details-closed' && without) {
                // Chromium keeps boxes inside a closed <details> (content-visibility), so getClientRects alone cannot tell. No engine without checkVisibility does that.
                unseen.set(`${engine} ${branch} details-closed`, (unseen.get(`${engine} ${branch} details-closed`) ?? true) && after.shown);
              } else if (REFUSED.includes(kind)) {
                counts.refused++;
                if (after.shown) fail(`${label}: answered true`);
              } else {
                counts.notLookedAt++;
                unseen.set(`${engine} ${branch} ${kind}`, (unseen.get(`${engine} ${branch} ${kind}`) ?? true) && after.shown);
              }
            }
      }

      // Zoom and a larger text size change the layout, never the answer. A 390 px window zoomed to 200% lays out 195 px wide.
      await page.setViewportSize({ width: 195, height: 422 });
      for (const surface of SURFACES) await honest(page, `${engine} ${branch} 390 zoom 200%`, surface, 'planted', 'long');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
      for (const surface of SURFACES) await honest(page, `${engine} ${branch} 390 text 200%`, surface, 'planted', 'long');
      await context.close();
    }
    console.log(`ok   ${engine} ${browser.version()}: both branches ran`);
  } finally {
    await browser.close();
  }
}

try {
  for (const engine of ENGINES) await run(engine);
} finally {
  await server.stop(true);
}

// The gate does not look at paint, scroll position or what is on top. Both engines must say the same there.
for (const kind of [...NOT_LOOKED_AT, 'own-name-hidden', 'details-closed']) {
  const answers = [...unseen].filter(([key]) => key.endsWith(` ${kind}`));
  console.log(`     not looked at, ${kind}: ${answers.map(([key, value]) => `${key.replace(` ${kind}`, '')} ${value}`).join(', ')}`);
  if (kind !== 'details-closed' && new Set(answers.map(([, value]) => value)).size > 1) fail(`${kind}: the engines answer differently`);
}
if (outOfView.size > 0) console.log(`     ${outOfView.size} honest lines were drawn below the fold of their dialog or page and seen after scrolling, for example: ${[...outOfView].slice(0, 3).join('; ')}`);
console.log(`     ${counts.honest} honest cases, ${counts.refused} refused cases, ${counts.notLookedAt} cases the gate does not look at, ${counts.ownName} hidden surfaces with no line to hide`);
if (failures.length > 0) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('ok   every honest case is answered true where its lines can be seen, and every case that must be refused is refused, in each engine and on each branch');
