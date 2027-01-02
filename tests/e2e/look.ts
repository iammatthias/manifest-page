// A writer's own accent and ground, from Studio's look chooser to the reader and print, in headless
// Chromium against the owner's preview (BASE_PORT, default 8787):
//
//   1. "Choose a look" when starting a publication: the preview shows the draft, eleven presets, Dusk
//      sets its layout and ground, a typed accent moves the preview at 4.5:1, a bad hex is refused
//      in one line and changes nothing, Ground Light is the Tint rule's ground, Own color moves a
//      mid-tone until ink reads on it.
//   2. The drag rule: while the accent picker is dragged the preview's colours follow and its
//      picture waits; when the drag rests the picture is drawn again in the colour the field shows.
//   3. A layout, a type, an accent and a ground of the writer's own; the publication is made, an
//      entry with a link, a quote and a treated picture is published; the publish card and home
//      wear the look.
//   4. The reader shows the signed ground exactly, the number, links and picture in the accent at
//      4.5:1 and 3:1, and the same in Display's Light and Dark, and the text colour with more contrast.
//   5. Settings show the stored accent and ground; a new preset is saved and signed; entry 1 keeps
//      its look and entry 2 has the new one.
//   6. A Night publication's treated picture prints in its accent made readable on white, not black.
//
// Every expected colour is computed with @manifest/content's own functions (deriveGround,
// groundFromColour, resolveLook, accentOnPaper). Checks are soft: each failure is recorded with its
// selector, the measured and expected values and a screenshot, and the run goes on.
//
// Evidence class: Chromium's virtual authenticator, with the SYNTHETIC large blob of large-blob.ts.
// Not evidence about Safari, a real device or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=1571 bun tests/e2e/look.ts
//   OUT (default tests/e2e/out/look) holds the screenshots, results.json and strings.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { contrastRatio, type Accent, type Branding } from '../../packages/content/src/branding';
import { deriveGround, groundFromColour, toOklch } from '../../packages/content/src/colour';
import { accentOnPaper, resolveLook, type ColorMode } from '../../packages/content/src/look';
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { chooseImages, describeImage, imagesSettled, makePicture } from './pictures';
import { openLink, printHref, useControl } from './reader';
import * as S from './studio';

const { q, byText, pointerClick } = S;
const OUT = resolve(process.env['OUT'] ?? 'tests/e2e/out/look');
mkdirSync(OUT, { recursive: true });
const WIDTHS = [320, 390, 768, 1280] as const;
const START = 'dialog[aria-labelledby="mp-start-title"]';
const SETTINGS = '[data-part="settings-page"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SHEET = 'article.mr-sheet';
const LABEL = 'virtual authenticator in headless Chromium, synthetic large blob';

// ---- Results ----
type Result = { part: string; ok: boolean; label: string; measured?: unknown; expected?: unknown; selector?: string; shot?: string };
const results: Result[] = [];
let part = '';
let lastShot = '';
function check(ok: boolean, label: string, info: { measured?: unknown; expected?: unknown; selector?: string } = {}) {
  const result: Result = { part, ok, label, ...info, ...(ok ? {} : { shot: lastShot }) };
  results.push(result);
  const detail = ok ? '' : ` | selector ${info.selector ?? '-'} | measured ${JSON.stringify(info.measured)} | expected ${JSON.stringify(info.expected)} | shot ${lastShot}`;
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${part}] ${label}${detail}`);
}
const skipped: string[] = [];
const notes: string[] = [];
const note = (line: string) => {
  notes.push(`[${part}] ${line}`);
  console.log(`note [${part}] ${line}`);
};

// ---- Colour arithmetic in Bun ----
const near = (a: string | null | undefined, b: string, tolerance = 2) => {
  if (!a || !/^#[0-9A-F]{6}$/i.test(a)) return false;
  const n = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [n(a), n(b)];
  return x.every((v, i) => Math.abs(v - y[i]!) <= tolerance);
};
const ratio = (a: string | null | undefined, b: string | null | undefined) => (a && b && /^#[0-9A-F]{6}$/i.test(a) && /^#[0-9A-F]{6}$/i.test(b) ? contrastRatio(a.toUpperCase() as Accent, b.toUpperCase() as Accent) : 0);
const chroma = (hex: string | null | undefined) => (hex && /^#[0-9A-F]{6}$/i.test(hex) ? toOklch(hex.toUpperCase() as Accent).c : 0);
const hue = (hex: string) => toOklch(hex as Accent).h;
type Look = Pick<Branding, 'palette' | 'accent' | 'typeface' | 'layout'>;
const expect = (look: Look, mode: ColorMode = 'publication') => resolveLook(look, mode);

// ---- In-page helpers, prepended to each evaluate ----
const PRE = `
  const el = (s) => document.querySelector(s);
  const hex = (v) => { const m = String(v ?? '').match(/[\\d.]+/g); return m && m.length >= 3 ? '#' + m.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase() : null; };
  const prop = (s, name) => { const e = el(s); return e ? getComputedStyle(e).getPropertyValue(name).trim().toUpperCase() : null; };
  const colour = (s, p) => { const e = el(s); return e ? hex(getComputedStyle(e)[p]) : null; };
  const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const dominantIn = (data, ground, step) => {
    const g = rgbOf(ground); const counts = new Map(); let total = 0, off = 0;
    for (let i = 0; i < data.length; i += 4 * step) {
      if (data[i + 3] < 200) continue;
      total++;
      if (Math.abs(data[i] - g[0]) < 24 && Math.abs(data[i + 1] - g[1]) < 24 && Math.abs(data[i + 2] - g[2]) < 24) continue;
      off++;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let best = -1, n = 0;
    for (const [k, c] of counts) if (c > n) { best = k; n = c; }
    return best < 0 ? { hex: null, share: 0, topShare: 0 } : { hex: '#' + best.toString(16).padStart(6, '0').toUpperCase(), share: off / Math.max(1, total), topShare: n / Math.max(1, off) };
  };
  const dominant = (s, ground) => { const c = el(s); if (!c || !c.width || !c.height) return null; return dominantIn(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, ground, 3); };
`;
const page = <T>(tab: Tab, body: string) => tab.evaluate<T>(`(() => { ${PRE} return (${body}); })()`);

// ---- Screens ----
async function size(tab: Tab, width: number) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
}
/** Screenshots at each width; fails on sideways overflow of the page or of an open dialog. `reveal` runs after each resize. */
async function shots(tab: Tab, name: string, widths: readonly number[] = WIDTHS, reveal?: string) {
  for (const width of widths) {
    await size(tab, width);
    await Bun.sleep(350);
    if (reveal) await tab.evaluate(reveal).catch(() => {});
    await Bun.sleep(100);
    const path = `${OUT}/${name}-${width}.png`;
    await tab.screenshot(path);
    lastShot = path;
    const wide = await tab.evaluate<{ doc: number; client: number; dialog: [number, number] | null }>(
      `(() => { const d = document.querySelector('dialog[open]'); return { doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, dialog: d ? [d.scrollWidth, d.clientWidth] : null }; })()`,
    );
    check(wide.doc <= wide.client && (!wide.dialog || wide.dialog[0] <= wide.dialog[1]), `${name} at ${width}px: no sideways overflow`, { measured: wide, expected: 'scrollWidth <= clientWidth', selector: 'html, dialog[open]' });
  }
  await size(tab, 1280);
  await Bun.sleep(200);
}

// ---- The chooser ----
const C = (scope: string) => ({
  preview: `${scope} .mp-look-preview .mp-pub`,
  canvas: `${scope} .mp-look-preview canvas.mp-treated`,
  presets: `${scope} fieldset.mp-choices.mp-look-presets`,
  layout: `${scope} select[data-part="layout"]`,
  type: `${scope} select[data-part="type"]`,
  picker: `${scope} input[data-part="accent-picker"]`,
  accent: `${scope} input[data-part="accent"]`,
  ground: `${scope} select[data-part="ground"]`,
  groundPicker: `${scope} input[data-part="ground-picker"]`,
  groundColour: `${scope} input[data-part="ground-colour"]`,
  error: `${scope} p.mp-field-error`,
  fields: `${scope} .mp-look-fields`,
});
type Chooser = ReturnType<typeof C>;

const value = (tab: Tab, selector: string) => tab.evaluate<string | null>(`${q(selector)}?.value ?? null`);
async function setSelect(tab: Tab, selector: string, to: string) {
  await tab.evaluate(`(() => { const s = ${q(selector)}; s.focus(); s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await Bun.sleep(150);
}
/** Types into a field as a person does and leaves it with Tab, which commits it (`change`). */
async function typeField(tab: Tab, selector: string, text: string, leave: 'Tab' | 'Enter' = 'Tab') {
  await tab.evaluate(`(() => { const f = ${q(selector)}; f.scrollIntoView({ block: 'center' }); f.focus(); f.select(); })()`);
  await tab.type(text);
  await tab.press(leave);
  await Bun.sleep(200);
}
/** The preview's colours as the sheet holds them. */
const previewColours = (tab: Tab, c: Chooser) =>
  page<{ lookBg: string | null; lookAccent: string | null; lookMark: string | null; pubAccent: string | null; pubBg: string | null; palette: string | null; layout: string | null; typeface: string | null; theme: string | null }>(
    tab,
    `{ lookBg: prop(${JSON.stringify(c.preview)}, '--look-bg'), lookAccent: prop(${JSON.stringify(c.preview)}, '--look-accent'), lookMark: prop(${JSON.stringify(c.preview)}, '--look-mark'), pubAccent: prop(${JSON.stringify(c.preview)}, '--pub-accent'), pubBg: prop(${JSON.stringify(c.preview)}, '--pub-bg'), palette: el(${JSON.stringify(c.preview)})?.dataset.palette ?? null, layout: el(${JSON.stringify(c.preview)})?.dataset.layout ?? null, typeface: el(${JSON.stringify(c.preview)})?.dataset.typeface ?? null, theme: el(${JSON.stringify(c.preview)})?.dataset.theme ?? null }`,
  );
/** Every string the chooser shows or speaks. */
const chooserStrings = (tab: Tab, scope: string) =>
  tab.evaluate<string[]>(`(() => {
    const root = document.querySelector(${JSON.stringify(`${scope} .mp-stack`)});
    if (!root) return [];
    const out = [];
    const add = (s) => { s = (s ?? '').replace(/\\s+/g, ' ').trim(); if (s) out.push(s); };
    root.querySelectorAll('legend, label.mp-label, .mp-choice-label, .mp-field-error, option, button').forEach((e) => add(e.textContent));
    root.querySelectorAll('optgroup').forEach((e) => add('optgroup: ' + e.label));
    root.querySelectorAll('[aria-label]').forEach((e) => add('aria-label: ' + e.getAttribute('aria-label')));
    root.querySelectorAll('input[placeholder]').forEach((e) => add('placeholder: ' + e.placeholder));
    return out;
  })()`);
/** The order Tab moves through, from `from`. */
async function focusOrder(tab: Tab, from: string, steps: number): Promise<string[]> {
  await tab.evaluate(`${q(from)}.focus()`);
  const order: string[] = [];
  for (let i = 0; i < steps; i++) {
    await tab.press('Tab');
    order.push(await tab.evaluate<string>(`(() => { const e = document.activeElement; if (!e) return '-'; return [e.localName, e.dataset.part && 'part=' + e.dataset.part, e.type && 'type=' + e.type, e.localName === 'input' && e.type === 'radio' ? 'value=' + e.value : '', e.getAttribute('aria-label') && 'aria=' + e.getAttribute('aria-label'), e.localName === 'button' ? '"' + e.textContent.trim() + '"' : ''].filter(Boolean).join(' '); })()`));
  }
  return order;
}

// ---- Publishing ----
/** Opens Publish on the open draft and chooses the publication `to` in "Publish to". */
async function openPublishTo(tab: Tab, to: string) {
  if (!(await S.publishOpen(tab)) && (await S.pressPublish(tab)) === 'start') throw new Error('Publish asked to start a publication');
  await tab.until(`${byText(PUBLISH, 'Sign and publish')}`, 'the publish dialog', 20_000).catch(async (error: Error) => {
    lastShot = `${OUT}/publish-stuck.png`;
    await tab.screenshot(lastShot);
    throw new Error(`${error.message}: the dialog says "${await S.textOf(tab, PUBLISH)}"`);
  });
  // "Publish to" can arrive some seconds after the dialog on a loaded machine: choose whenever it shows, until the card names `to`.
  let chosen = '';
  for (let start = Date.now(); Date.now() - start < 40_000; await Bun.sleep(250)) {
    chosen = await S.publishToNamed(tab, to);
    if ((await S.textOf(tab, `${PUBLISH} .mp-pub .mp-pub-name`)) === to) break;
  }
  const sign = byText(PUBLISH, 'Sign and publish');
  await tab.until(`${q(`${PUBLISH} .mp-pub .mp-pub-name`)}?.textContent.trim() === ${JSON.stringify(to)} && ${sign} && !${sign}.disabled`, `"Sign and publish" for ${to}`, 30_000).catch(async (error: Error) => {
    lastShot = `${OUT}/publish-stuck.png`;
    await tab.screenshot(lastShot);
    throw new Error(`${error.message} (chose: ${chosen}; card name "${await S.textOf(tab, `${PUBLISH} .mp-pub .mp-pub-name`)}"; disabled ${await tab.evaluate(`${sign}?.disabled`)}; the dialog says "${await S.textOf(tab, PUBLISH)}")`);
  });
}
async function signAndPublish(tab: Tab): Promise<string> {
  await S.pressStage(tab, 'Sign and publish');
  await tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const failure = await S.textOf(tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`publishing: ${failure}`);
  return tab.evaluate<string>(`${byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
}
/** A draft with a paragraph, a treated picture, a quote and a link (in that order: the first three blocks are the sample). */
async function writeRich(tab: Tab, title: string, seed: number) {
  await S.writeDraft(tab, { title, body: 'We walked to the weir at first light and the water was high.' });
  const photo = await makePicture(tab, { name: `look-${seed}.jpg`, width: 2400, height: 1600, grain: 18, seed });
  await chooseImages(tab, [photo]);
  await imagesSettled(tab, 1, 60_000);
  await describeImage(tab, 0, 'Hills over the weir');
  await S.chooseMode(tab, 'Markdown');
  await tab.evaluate(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
  await tab.type('\n\n> The water keeps its own time.\n\nRead [the river notes](https://example.com/river).\n');
  await S.chooseMode(tab, 'Writing');
  await S.waitSaved(tab);
}
const sectionOf = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name')?.textContent.trim() === ${JSON.stringify(name)})`;

// ---- The reader ----
type Read = { lookBg: string | null; bg: string | null; fg: string | null; theme: string | null; palette: string | null; layout: string | null; number: string | null; link: string | null; mode: string | null };
const readSheet = (tab: Tab) =>
  page<Read>(
    tab,
    `{ lookBg: prop('${SHEET}', '--look-bg'), bg: colour('${SHEET}', 'backgroundColor'), fg: prop('${SHEET}', '--pub-fg') || colour('${SHEET} .mr-body p', 'color'), theme: el('${SHEET}')?.dataset.theme ?? null, palette: el('${SHEET}')?.dataset.palette ?? null, layout: el('${SHEET}')?.dataset.layout ?? null, number: colour('${SHEET} .mp-pub-number', 'color'), link: colour('${SHEET} .mr-body a', 'color'), mode: document.querySelector('[data-color-mode]')?.dataset.colorMode ?? null }`,
  );
/** The picture's most frequent colour that is not the ground, once it is drawn. */
async function pictureMark(tab: Tab, ground: string): Promise<{ hex: string | null; share: number; topShare: number } | null> {
  const canvas = `${SHEET} canvas.mp-treated`;
  await tab.until(`(() => { const c = ${q(canvas)}; return !!c && c.width > 100; })()`, 'the picture drawn', 20_000).catch(() => {});
  await Bun.sleep(400);
  return page(tab, `dominant(${JSON.stringify(canvas)}, ${JSON.stringify(ground)})`);
}
async function display(tab: Tab, choose: (dialog: string) => string) {
  await useControl(tab, 'Display');
  await tab.until(`${q('dialog.mr-prefs')}?.open`, 'Display');
  await tab.evaluate(choose('dialog.mr-prefs'));
  await tab.press('Escape');
  await Bun.sleep(500);
}
const mode = (label: string) => (dialog: string) => `[...document.querySelectorAll('${dialog} .mp-check')].find((l) => l.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`;

/** The reader checks for one scheme: ground exact, number and links in the accent's text shade, picture in its mark shade. */
async function readerScheme(tab: Tab, look: Look, as: ColorMode, name: string) {
  const want = expect(look, as);
  const got = await readSheet(tab);
  check(got.lookBg === want.ground.background && got.bg === want.ground.background, `${name}: the ground is ${want.ground.background}`, { selector: `${SHEET} --look-bg / background-color`, measured: [got.lookBg, got.bg], expected: want.ground.background });
  check(got.theme === want.ground.scheme, `${name}: the sheet's scheme is ${want.ground.scheme}`, { selector: `${SHEET}[data-theme]`, measured: got.theme, expected: want.ground.scheme });
  check(near(got.number, want.accent.text) && ratio(got.number, got.bg) >= 4.5, `${name}: the number is the accent's text shade at 4.5:1`, { selector: `${SHEET} .mp-pub-number color`, measured: `${got.number} at ${ratio(got.number, got.bg).toFixed(2)}:1`, expected: `${want.accent.text} at >= 4.5:1` });
  check(near(got.link, want.accent.text) && ratio(got.link, got.bg) >= 4.5, `${name}: links are the accent's text shade at 4.5:1`, { selector: `${SHEET} .mr-body a color`, measured: `${got.link} at ${ratio(got.link, got.bg).toFixed(2)}:1`, expected: `${want.accent.text} at >= 4.5:1` });
  check(chroma(got.number) > 0.04 && got.number !== want.ground.foreground, `${name}: the number carries a colour, not the text colour`, { selector: `${SHEET} .mp-pub-number`, measured: `${got.number} chroma ${chroma(got.number).toFixed(3)}`, expected: `chroma > 0.04, not ${want.ground.foreground}` });
  const mark = await pictureMark(tab, want.ground.background);
  check(!!mark?.hex && near(mark.hex, want.accent.mark, 3) && ratio(mark.hex, want.ground.background) >= 3 && !near(mark.hex, want.ground.foreground, 6), `${name}: the picture is drawn in the accent's mark shade at 3:1, not the text colour`, { selector: `${SHEET} canvas.mp-treated pixels`, measured: mark && `${mark.hex} (${(mark.share * 100).toFixed(0)}% off-ground, ${ratio(mark.hex, want.ground.background).toFixed(2)}:1)`, expected: `${want.accent.mark} at >= 3:1; text is ${want.ground.foreground}` });
  return { want, got, mark };
}

/**
 * The drag rule: 20 `input` events on the accent picker within about 100 ms, counting every canvas
 * draw; the preview's colours follow and no picture is drawn; a `change` then rests it, and the
 * picture is drawn again within 400 ms in the colour the hex field shows. `picture`: whether the
 * preview holds a treated picture, without which the redraw half cannot be observed.
 */
async function dragRule(tab: Tab, c: Chooser, picture: boolean, where: string) {
  const ground = (await previewColours(tab, c)).lookBg!;
  // Dark blues and plums: each has 3:1 or more on a light ground, the last unlike the start.
  const light = ratio('#000000', ground) >= ratio('#FFFFFF', ground);
  const burst = Array.from({ length: 20 }, (_, i) => (light ? `#${(0x10 + i * 2).toString(16).padStart(2, '0')}10${(0x30 + i * 3).toString(16).padStart(2, '0')}` : `#F0${(0xa0 + i * 2).toString(16)}${(0x60 + i * 3).toString(16)}`).toUpperCase());
  const last = burst.at(-1)!;
  check(ratio(last, ground) >= 3, `${where}: the burst ends on a colour with 3:1 on the ground (so a redraw would show)`, { measured: `${last} on ${ground}: ${ratio(last, ground).toFixed(2)}:1`, expected: '>= 3:1' });
  const run = await tab.evaluate<{ before: string; seen: string[]; during: string; putsDuring: number; burstMs: number; putsAfter: number; settleMs: number; field: string; lookMark: string }>(`(async () => {
    const picker = document.querySelector(${JSON.stringify(c.picker)});
    const sheet = document.querySelector(${JSON.stringify(c.preview)});
    const proto = CanvasRenderingContext2D.prototype;
    window.__put ??= proto.putImageData;
    proto.putImageData = function (...args) { window.__puts = (window.__puts ?? 0) + 1; return window.__put.apply(this, args); };
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    for (let i = 0; i < 6; i++) await frame();
    window.__puts = 0;
    const accent = () => getComputedStyle(sheet).getPropertyValue('--look-accent').trim().toUpperCase();
    const before = accent();
    const seen = [];
    const t0 = performance.now();
    for (const colour of ${JSON.stringify(burst.map((b) => b.toLowerCase()))}) {
      picker.value = colour;
      picker.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 4));
      seen.push(accent());
    }
    const burstMs = performance.now() - t0;
    await frame();
    const during = accent();
    const putsDuring = window.__puts;
    const tEnd = performance.now();
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    while (window.__puts === 0 && performance.now() - tEnd < 400) await frame();
    const settleMs = performance.now() - tEnd;
    await frame();
    return { before, seen: [...new Set(seen)], during, putsDuring, burstMs, putsAfter: window.__puts, settleMs, field: document.querySelector(${JSON.stringify(c.accent)}).value, lookMark: getComputedStyle(sheet).getPropertyValue('--look-mark').trim().toUpperCase() };
  })()`);
  note(`${where} burst: 20 input events in ${run.burstMs.toFixed(0)} ms; --look-accent took ${run.seen.length} values (${run.before} to ${run.during}); ${run.putsDuring} draws during, ${run.putsAfter} after, first ${run.settleMs.toFixed(0)} ms after change`);
  check(run.burstMs <= 130, `${where}: the 20 events arrive within about 100 ms`, { measured: `${run.burstMs.toFixed(0)} ms`, expected: '<= 100 ms (130 allowed for timers)' });
  check(run.during !== run.before && run.seen.length > 1, `${where}: during the drag the preview's --look-accent changes`, { selector: `${c.preview} --look-accent`, measured: { before: run.before, during: run.during, distinct: run.seen.length }, expected: 'changes' });
  check(run.field === last, `${where}: the hex field shows the colour the drag rested on`, { selector: c.accent, measured: run.field, expected: last });
  const shot = `${OUT}/drag-rested-${where}-1280.png`;
  await tab.screenshot(shot);
  lastShot = shot;
  if (!picture) {
    skipped.push(`${where} drag: the redraw count (0 during, >= 1 after) needs a picture in the preview, and there is none`);
    return;
  }
  check(run.putsDuring === 0, `${where}: during the drag no picture is redrawn`, { selector: 'CanvasRenderingContext2D.putImageData', measured: run.putsDuring, expected: 0 });
  check(run.putsAfter >= 1 && run.settleMs <= 400, `${where}: within 400 ms of the drag resting the picture is drawn again`, { selector: 'CanvasRenderingContext2D.putImageData', measured: `${run.putsAfter} draws, first at ${run.settleMs.toFixed(0)} ms`, expected: '>= 1 within 400 ms' });
  const mark = await page<{ hex: string | null } | null>(tab, `dominant(${JSON.stringify(c.canvas)}, ${JSON.stringify(ground)})`);
  check(near(mark?.hex, run.lookMark, 3), `${where}: the redrawn picture is in the rested accent's mark shade`, { selector: `${c.canvas} pixels`, measured: mark?.hex, expected: run.lookMark });
}

// =========================================================================================
const hashBefore = (await Bun.file(process.env['PREVIEW_LOG'] ?? '/tmp/manifest-preview-watch.log').text().catch(() => '')).trim().split('\n').slice(-1)[0] ?? '';
console.log(`look journey on ${S.STUDIO} and ${S.READER}; preview: ${hashBefore}; evidence: ${LABEL}`);

let links: { first: string; second: string } | null = null;
const TINTED = 'Tinted';
const ACCENT = '#C2185B' as Accent;
const OWN_GROUND = '#10231C' as Accent;
const stored = groundFromColour(OWN_GROUND).background;
const finalLook: Look = { palette: stored, accent: ACCENT, typeface: 'sans', layout: 'margin' };
const strings: Record<string, string[]> = {};
const order: Record<string, string[]> = {};

const tab = await launch(9780);
try {
  await size(tab, 1280);
  await syntheticLargeBlob(tab);
  await S.withPasskey(tab);

  // -------------------------------------------------------------------- 1
  part = '1 choose';
  let c = C(START);
  let pictureInPreview = false;
  try {
    check((await S.openStudio(tab, '/write', { publication: 'Field Notes' })) === 'writing', 'a passkey at the gate and a first publication');
    await writeRich(tab, 'Look test', 21);
    await S.goHome(tab);
    await S.newPublication(tab, { name: TINTED, until: 'look' });
    await tab.until(q(c.preview), 'the preview');
    await tab.until(`${q(`${c.preview} .mp-pub-title`)}?.textContent.trim() === 'Look test'`, 'the preview to show the draft', 10_000).catch(() => {});
    check((await S.textOf(tab, `${c.preview} .mp-pub-title`)) === 'Look test', 'the preview shows the draft', { selector: `${c.preview} .mp-pub-title`, measured: await S.textOf(tab, `${c.preview} .mp-pub-title`), expected: 'Look test' });
    pictureInPreview = await tab.until(q(c.canvas), 'a treated picture in the preview', 20_000).then(() => true, () => false);
    const body = await tab.evaluate<string>(`${q(`${c.preview} .mp-pub-body`)}?.innerHTML.slice(0, 300) ?? 'no body'`);
    lastShot = `${OUT}/start-look-1280.png`;
    await tab.screenshot(lastShot);
    check(pictureInPreview, 'the preview holds the draft\'s treated picture', { selector: c.canvas, measured: `${pictureInPreview}; body: ${body}`, expected: true });
    const presets = await tab.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${c.presets} input[type="radio"]`)})].map((r) => r.value)`);
    check(presets.join() === 'paper,#FFFFFF,newsprint,wheat,sage,mist,clay,night,dusk,deep,ember', 'eleven presets, one per named ground and Plain', { selector: `${c.presets} input`, measured: presets, expected: 'paper..ember (11)' });
    strings['start'] = await chooserStrings(tab, START);
    await shots(tab, 'start-look');
    await shots(tab, 'start-look-fields', WIDTHS, `${q(c.fields)}.scrollIntoView({ block: 'start' })`);
    for (const width of [320, 390]) {
      await size(tab, width);
      await Bun.sleep(300);
      const m = await tab.evaluate<{ sw: number; cw: number; overflowX: string; preview: number; vh: number; fieldsTop: number }>(`(() => { const p = ${q(c.presets)}; const r = ${q(`${START} .mp-look-preview`)}.getBoundingClientRect(); return { sw: p.scrollWidth, cw: p.clientWidth, overflowX: getComputedStyle(p).overflowX, preview: Math.round(r.height), vh: innerHeight, fieldsTop: Math.round(${q(c.fields)}.getBoundingClientRect().top - ${q(START)}.getBoundingClientRect().top + ${q(START)}.scrollTop) }; })()`);
      check(m.sw <= m.cw, `all eleven presets are in sight at ${width}px, with no sideways scroll`, { selector: c.presets, measured: m, expected: 'scrollWidth <= clientWidth' });
      note(`at ${width}px the preview is ${m.preview} px tall in a ${m.vh} px window; the Layout field starts ${m.fieldsTop} px down the dialog`);
    }
    await size(tab, 1280);
    order['start'] = await focusOrder(tab, `${START} #mp-start-title`, 12);
    note(`Tab order from the heading: ${order['start'].join(' > ')}`);

    // Plain
    await pointerClick(tab, q(`${START} input[value="#FFFFFF"]`));
    await Bun.sleep(300);
    const plain = await previewColours(tab, c);
    check(plain.lookBg === '#FFFFFF' && plain.lookAccent === '#0000EE' && plain.typeface === 'sans' && plain.layout === 'column', 'Plain is white, with link blue, the system face and the column layout', { selector: c.preview, measured: plain, expected: ['#FFFFFF', '#0000EE', 'sans', 'column'] });
    await shots(tab, 'start-plain');

    // Dusk
    await pointerClick(tab, q(`${START} input[value="dusk"]`));
    await Bun.sleep(300);
    let p = await previewColours(tab, c);
    const dusk = expect({ palette: 'dusk', accent: '#D4A012', typeface: 'display', layout: 'cover' });
    check((await value(tab, c.layout)) === 'cover' && p.layout === 'cover', 'Dusk sets layout Cover on the select and the preview', { selector: `${c.layout}, ${c.preview}[data-layout]`, measured: [await value(tab, c.layout), p.layout], expected: 'cover' });
    check(p.palette === 'dusk' && p.lookBg === dusk.ground.background && (await value(tab, c.ground)) === 'dusk', 'Dusk sets the preview\'s ground and Ground shows Dusk', { selector: `${c.preview}[data-palette], ${c.ground}`, measured: [p.palette, p.lookBg, await value(tab, c.ground)], expected: ['dusk', dusk.ground.background, 'dusk'] });
    check((await value(tab, c.accent)) === '#D4A012' && (await value(tab, c.type)) === 'display', 'Dusk fills accent #D4A012 and type Display', { selector: `${c.accent}, ${c.type}`, measured: [await value(tab, c.accent), await value(tab, c.type)], expected: ['#D4A012', 'display'] });

    // A typed accent
    await typeField(tab, c.accent, '#0038FF');
    p = await previewColours(tab, c);
    const blueOnDusk = expect({ palette: 'dusk', accent: '#0038FF', typeface: 'display', layout: 'cover' });
    check((await value(tab, c.picker)) === '#0038ff', 'the picker follows the typed accent', { selector: c.picker, measured: await value(tab, c.picker), expected: '#0038ff' });
    check((await value(tab, c.ground)) === 'dusk' && p.palette === 'dusk', 'Ground stays Dusk (a named ground does not follow the accent)', { selector: c.ground, measured: [await value(tab, c.ground), p.palette], expected: 'dusk' });
    check(p.lookAccent === blueOnDusk.accent.text && p.pubAccent === blueOnDusk.accent.text, 'the preview\'s link colour is the accent made readable on Dusk', { selector: `${c.preview} --look-accent / --pub-accent`, measured: [p.lookAccent, p.pubAccent], expected: blueOnDusk.accent.text });
    check(ratio(p.pubAccent, p.pubBg) >= 4.5, 'the preview\'s link colour has 4.5:1 on its ground', { selector: `${c.preview} --pub-accent on --pub-bg`, measured: `${p.pubAccent} on ${p.pubBg}: ${ratio(p.pubAccent, p.pubBg).toFixed(2)}:1`, expected: '>= 4.5:1' });

    // A bad hex
    const before = { p, picker: await value(tab, c.picker) };
    await typeField(tab, c.accent, 'zzz');
    lastShot = `${OUT}/bad-hex-390.png`;
    await size(tab, 390);
    await Bun.sleep(300);
    await tab.evaluate(`${q(c.accent)}.scrollIntoView({ block: 'center' })`);
    await tab.screenshot(lastShot);
    await size(tab, 1280);
    strings['start-bad-hex'] = await chooserStrings(tab, START);
    const error = await S.textOf(tab, c.error);
    check(error === 'This is not a color code. Use 6 hex digits, such as #8C3B2E.', 'a bad hex shows the error line', { selector: c.error, measured: error, expected: 'This is not a color code. Use 6 hex digits, such as #8C3B2E.' });
    check((await tab.evaluate<string | null>(`${q(c.accent)}.getAttribute('aria-invalid')`)) === 'true', 'the accent field is marked invalid', { selector: `${c.accent}[aria-invalid]`, measured: await tab.evaluate(`${q(c.accent)}.getAttribute('aria-invalid')`), expected: 'true' });
    const afterBad = { p: await previewColours(tab, c), picker: await value(tab, c.picker) };
    check(JSON.stringify(afterBad) === JSON.stringify(before), 'a bad hex changes nothing in the preview or the picker', { selector: `${c.preview}, ${c.picker}`, measured: afterBad, expected: before });

    // Ground Light
    await setSelect(tab, c.ground, 'light');
    p = await previewColours(tab, c);
    const tint = deriveGround('#0038FF', 'light').background;
    check(p.lookBg === tint && p.palette === 'own' && (await value(tab, c.ground)) === 'light', 'Ground Light is the Tint rule\'s light ground for the accent', { selector: `${c.preview} --look-bg`, measured: [p.lookBg, p.palette, await value(tab, c.ground)], expected: [tint, 'own', 'light'] });
    const stale = { error: await S.textOf(tab, c.error), field: await value(tab, c.accent) };
    note(`after the bad hex, choosing Ground Light leaves the error line "${stale.error}" and the accent field reading "${stale.field}"`);
    // An observation, not a gate: recorded in notes above.

    // Own color
    await setSelect(tab, c.ground, 'own');
    check(!!(await tab.evaluate<boolean>(`!!${q(c.groundColour)} && !!${q(c.groundPicker)}`)), 'Own color shows a ground picker and hex field', { selector: `${c.groundPicker}, ${c.groundColour}`, measured: await tab.evaluate(`!!${q(c.groundColour)}`), expected: true });
    check((await value(tab, c.groundColour)) === tint, 'Own color starts from the ground shown', { selector: c.groundColour, measured: await value(tab, c.groundColour), expected: tint });
    await typeField(tab, c.groundColour, '#FF0000');
    const moved = groundFromColour('#FF0000').background;
    if (moved !== '#FF6352') note(`groundFromColour('#FF0000') is ${moved}, not the brief's #FF6352`);
    p = await previewColours(tab, c);
    check((await value(tab, c.groundColour)) === moved && p.lookBg === moved && (await value(tab, c.ground)) === 'own', `a red of the writer's own is moved to ${moved} and is the ground`, { selector: `${c.groundColour}, ${c.preview} --look-bg`, measured: [await value(tab, c.groundColour), p.lookBg, await value(tab, c.ground)], expected: [moved, moved, 'own'] });
    check((await value(tab, c.groundPicker)) === moved.toLowerCase(), 'the ground picker follows', { selector: c.groundPicker, measured: await value(tab, c.groundPicker), expected: moved.toLowerCase() });
    check((await S.textOf(tab, c.error)) === '', 'a good hex clears the error line', { selector: c.error, measured: await S.textOf(tab, c.error), expected: '' });
    strings['start-own-ground'] = await chooserStrings(tab, START);
    await shots(tab, 'start-own-ground', [390, 1280], `${q(c.fields)}.scrollIntoView({ block: 'start' })`);
  } catch (error) {
    lastShot = `${OUT}/part1-stopped.png`;
    await tab.screenshot(lastShot).catch(() => {});
    const screen = await tab.evaluate<string>(`document.body?.innerText.replace(/\\s+/g, ' ').slice(0, 300) ?? ''`).catch(() => '');
    check(false, `part 1 stopped: ${error instanceof Error ? error.message : error} (screen: "${screen}"; problems: ${tab.problems.slice(0, 3).join(' | ')})`);
  }

  // -------------------------------------------------------------------- 2
  part = '2 drag';
  try {
    if (!pictureInPreview) note('the start preview holds no picture, so only the colour half of the drag rule runs here; the redraw half is tried in Settings (part 5)');
    await dragRule(tab, c, pictureInPreview, 'start');
  } catch (error) {
    check(false, `part 2 stopped: ${error instanceof Error ? error.message : error}`);
  }

  // -------------------------------------------------------------------- 3
  part = '3 publish';
  try {
    await setSelect(tab, c.layout, 'margin');
    await setSelect(tab, c.type, 'sans');
    await typeField(tab, c.accent, ACCENT);
    await setSelect(tab, c.ground, 'own');
    await typeField(tab, c.groundColour, OWN_GROUND);
    const p = await previewColours(tab, c);
    check(p.layout === 'margin' && p.typeface === 'sans', 'the selects set the preview\'s layout and type', { selector: `${c.preview}[data-layout][data-typeface]`, measured: [p.layout, p.typeface], expected: ['margin', 'sans'] });
    check(p.lookBg === stored && (await value(tab, c.groundColour)) === stored, `the dark green ground is ${stored}`, { selector: `${c.preview} --look-bg, ${c.groundColour}`, measured: [p.lookBg, await value(tab, c.groundColour)], expected: stored });
    if (stored !== OWN_GROUND) note(`groundFromColour('${OWN_GROUND}') moved it to ${stored}`);
    await shots(tab, 'start-final', WIDTHS, `${q(c.fields)}.scrollIntoView({ block: 'start' })`);
    await pointerClick(tab, byText(START, 'Continue'));
    await tab.until(`!${q(START)}?.open`, 'the publication to be made', 20_000);
    await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${sectionOf(TINTED)}`, 'home listing Tinted', 20_000);

    // Home's strip
    const strip = await page<{ layout: string; bg: string; palette: string }>(tab, `(() => { const s = ${sectionOf(TINTED)}.querySelector('.mp-pub[data-size="strip"]'); return { layout: s.dataset.layout, palette: s.dataset.palette, bg: getComputedStyle(s).getPropertyValue('--look-bg').trim().toUpperCase() }; })()`);
    await shots(tab, 'home', WIDTHS, `${sectionOf(TINTED)}.scrollIntoView({ block: 'center' })`);
    check(strip.layout === 'margin' && strip.bg === stored && strip.palette === 'own', 'home\'s strip wears the look', { selector: '[data-part="publication"] .mp-pub[data-size="strip"]', measured: strip, expected: { layout: 'margin', bg: stored, palette: 'own' } });
    const cards = await tab.evaluate<number>(`${sectionOf(TINTED)}.querySelectorAll('.mp-pub:not([data-size="strip"])').length`);
    note(`home shows ${cards} card(s) other than the strip for ${TINTED}`);

    // Publish entry 1 to Tinted: a new draft (a draft with no publication is offered every one; 'Look test' belongs to Field Notes).
    await S.newDraft(tab);
    await writeRich(tab, 'Tinted entry', 22);
    await openPublishTo(tab, TINTED);
    const card = await page<{ layout: string; bg: string; palette: string }>(tab, `(() => { const s = el(${JSON.stringify(`${PUBLISH} .mp-pub`)}); return { layout: s.dataset.layout, palette: s.dataset.palette, bg: getComputedStyle(s).getPropertyValue('--look-bg').trim().toUpperCase() }; })()`);
    await shots(tab, 'publish-card');
    check(card.layout === 'margin' && card.bg === stored, 'the publish card wears the look', { selector: `${PUBLISH} .mp-pub`, measured: card, expected: { layout: 'margin', bg: stored } });
    const first = await signAndPublish(tab);
    check(first.startsWith(`${S.READER}/read#`), 'entry 1 is published as a reader link', { measured: first.slice(0, 40), expected: `${S.READER}/read#` });
    await shots(tab, 'published-card', [390, 1280]);
    await S.closePublish(tab);
    links = { first, second: '' };
  } catch (error) {
    check(false, `part 3 stopped: ${error instanceof Error ? error.message : error}`);
  }

  // -------------------------------------------------------------------- 4
  part = '4 reader';
  if (!links) skipped.push('part 4: no link from part 3');
  else
    try {
      const opened = await openLink(tab, links.first);
      check(opened.state === 'verified', 'the link verifies', { measured: opened, expected: 'verified' });
      await shots(tab, 'reader-own', [390, 1280]);
      const own = await readerScheme(tab, finalLook, 'publication', 'own ground');
      check(own.got.lookBg === stored, 'the reader\'s --look-bg is the signed ground exactly', { selector: `${SHEET} --look-bg`, measured: own.got.lookBg, expected: stored });

      await display(tab, mode('Light'));
      await shots(tab, 'reader-light', [390, 1280]);
      const light = await readerScheme(tab, finalLook, 'light', 'Display Light');
      const hueGap = Math.abs(((hue(light.want.ground.background) - hue(stored) + 540) % 360) - 180);
      check(light.got.theme === 'light' && hueGap <= 25, 'Light keeps the ground\'s hue family', { selector: `${SHEET}`, measured: `${light.got.lookBg} hue ${hue(light.got.lookBg ?? '#000000').toFixed(0)} vs ${stored} hue ${hue(stored).toFixed(0)}`, expected: 'same hue within 25 degrees' });

      await display(tab, mode('Dark'));
      await shots(tab, 'reader-dark', [390, 1280]);
      await readerScheme(tab, finalLook, 'dark', 'Display Dark');

      await display(tab, (d) => `[...document.querySelectorAll('${d} .mp-check')].find((l) => l.textContent.trim() === 'Increase contrast').querySelector('input').click()`);
      await shots(tab, 'reader-contrast', [390, 1280]);
      const high = await readSheet(tab);
      const fg = expect(finalLook, 'dark').ground.foreground;
      check(high.number === fg && high.link === fg, 'with more contrast the number and links are the text colour', { selector: `${SHEET}[data-contrast="high"] .mp-pub-number, a`, measured: [high.number, high.link], expected: fg });
      const highMark = await pictureMark(tab, high.bg ?? stored);
      note(`with more contrast the picture is drawn in ${highMark?.hex} (text is ${fg})`);

      await useControl(tab, 'Display');
      await tab.until(`${q('dialog.mr-prefs')}?.open`, 'Display');
      await tab.evaluate(`[...document.querySelectorAll('dialog.mr-prefs button')].find((b) => b.textContent.trim() === 'Reset').click()`);
      await tab.press('Escape');
      await Bun.sleep(400);
      const reset = await readSheet(tab);
      check(reset.mode === 'publication' && reset.lookBg === stored, 'Reset returns to the publication\'s own ground', { selector: '[data-color-mode]', measured: [reset.mode, reset.lookBg], expected: ['publication', stored] });
    } catch (error) {
      check(false, `part 4 stopped: ${error instanceof Error ? error.message : error}`);
    }

  // -------------------------------------------------------------------- 5
  part = '5 settings';
  if (!links) skipped.push('part 5: no link from part 3');
  else
    try {
      c = C(SETTINGS);
      await S.openStudio(tab, '/');
      await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${sectionOf(TINTED)}`, 'home', 20_000);
      await pointerClick(tab, `${sectionOf(TINTED)}.querySelector('[data-part="settings"]')`);
      const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
      const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
      await tab.until(`${q(SETTINGS)} && ${saveStep} && !${saveStep}.disabled && ${q(c.preview)}`, 'settings with the read prepared', 20_000);
      await Bun.sleep(400);
      const shown = { accent: await value(tab, c.accent), ground: await value(tab, c.ground), groundColour: await value(tab, c.groundColour), layout: await value(tab, c.layout), type: await value(tab, c.type) };
      check(shown.accent === ACCENT && shown.ground === 'own' && shown.groundColour === stored && shown.layout === 'margin' && shown.type === 'sans', 'settings show the stored accent and own ground', { selector: `${c.accent}, ${c.ground}, ${c.groundColour}`, measured: shown, expected: { accent: ACCENT, ground: 'own', groundColour: stored, layout: 'margin', type: 'sans' } });
      strings['settings'] = await chooserStrings(tab, SETTINGS);
      await shots(tab, 'settings-look');
      await shots(tab, 'settings-look-fields', WIDTHS, `${q(c.fields)}.scrollIntoView({ block: 'start' })`);
      const settingsPicture = await tab.until(q(c.canvas), 'a picture in the settings preview', 10_000).then(() => true, () => false);
      const settingsBody = await tab.evaluate<string>(`${q(`${c.preview} .mp-pub-body`)}?.innerHTML.slice(0, 200) ?? 'no body'`);
      lastShot = `${OUT}/settings-look-1280.png`;
      check(settingsPicture, 'the settings preview holds the publication\'s treated picture', { selector: c.canvas, measured: `${settingsPicture}; body: ${settingsBody}`, expected: true });
      if (settingsPicture) await dragRule(tab, c, true, 'settings');
      else skipped.push('settings drag: no picture in the settings preview either');
      await pointerClick(tab, q(`${SETTINGS} input[value="wheat"]`));
      await Bun.sleep(300);
      const almanac = await previewColours(tab, c);
      check(almanac.palette === 'wheat' && almanac.layout === 'chapbook', 'Almanac sets the preview to Wheat and Chapbook', { selector: `${c.preview}`, measured: [almanac.palette, almanac.layout], expected: ['wheat', 'chapbook'] });
      await pointerClick(tab, saveStep);
      await tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
      await pointerClick(tab, signStep);
      await tab.until(`!${q(SETTINGS)}`, 'the settings to close after signing', 20_000);
      check(true, 'the new look is saved and signed');

      await S.newDraft(tab);
      await S.writeDraft(tab, { title: 'Second entry', body: 'The second walk went further.' });
      await S.chooseMode(tab, 'Markdown');
      await tab.evaluate(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
      await tab.type('\n\nSee [the map](https://example.com/map).\n');
      await S.chooseMode(tab, 'Writing');
      await S.waitSaved(tab);
      await openPublishTo(tab, TINTED);
      links.second = await signAndPublish(tab);
      await S.closePublish(tab);

      await openLink(tab, links.first);
      const one = await readSheet(tab);
      check(one.lookBg === stored && one.palette === 'own' && one.layout === 'margin', 'entry 1 still opens in its own look', { selector: SHEET, measured: one, expected: { lookBg: stored, palette: 'own', layout: 'margin' } });
      await openLink(tab, links.second);
      const two = await readSheet(tab);
      const wheat = expect({ palette: 'wheat', accent: '#75560A', typeface: 'book', layout: 'chapbook' });
      check(two.palette === 'wheat' && two.lookBg === wheat.ground.background && two.layout === 'chapbook' && near(two.link, wheat.accent.text), 'entry 2 opens in the Almanac look', { selector: SHEET, measured: two, expected: { palette: 'wheat', lookBg: wheat.ground.background, layout: 'chapbook', link: wheat.accent.text } });
      await shots(tab, 'reader-entry2', [390, 1280]);
    } catch (error) {
      check(false, `part 5 stopped: ${error instanceof Error ? error.message : error}`);
    }
  check(tab.problems.length === 0, 'no console errors, exceptions or CSP violations in the first browser', { measured: tab.problems.slice(0, 6), expected: [] });
} finally {
  tab.close();
}

// -------------------------------------------------------------------- 6
part = '6 print';
const night = await launch(9781);
try {
  await size(night, 1280);
  await syntheticLargeBlob(night);
  await S.withPasskey(night);
  await S.openStudio(night, '/write', { publication: 'Plain' });
  await S.goHome(night);
  await S.newPublication(night, { name: 'Night press', until: 'look' });
  const c = C(START);
  await pointerClick(night, q(`${START} input[value="night"]`));
  await Bun.sleep(300);
  check((await value(night, c.accent)) === '#D4A012', 'Night fills accent #D4A012', { selector: c.accent, measured: await value(night, c.accent), expected: '#D4A012' });
  // Enter in the hex field, once, to see what it does inside the step's form.
  await typeField(night, c.accent, '#123456', 'Enter');
  await Bun.sleep(1500);
  const stillOpen = await night.evaluate<boolean>(`!!${q(START)}?.open`);
  note(`Enter in the accent field ${stillOpen ? `keeps the step open (field ${await value(night, c.accent)}, preview accent ${(await previewColours(night, c)).lookAccent})` : 'submits the step: the publication is made at once'}`);
  if (stillOpen) {
    await typeField(night, c.accent, '#D4A012');
    lastShot = `${OUT}/enter-then-retype-1280.png`;
    await night.evaluate(`${q(c.accent)}.scrollIntoView({ block: 'center' })`);
    await night.screenshot(lastShot);
    const retyped = { field: await value(night, c.accent), picker: await value(night, c.picker), preview: (await previewColours(night, c)).lookAccent, focus: await night.evaluate<string>(`document.activeElement?.dataset.part ?? document.activeElement?.localName ?? ''`) };
    check(retyped.field === '#D4A012' && retyped.picker === '#d4a012', 'after Enter, a second accent typed and left with Tab is taken', { selector: `${c.accent}, ${c.picker}`, measured: retyped, expected: { field: '#D4A012', picker: '#d4a012' } });
    if (retyped.picker !== '#d4a012') {
      // The field and the look disagree; the Night preset puts the accent back for the print check.
      await pointerClick(night, q(`${START} input[value="night"]`));
      await Bun.sleep(300);
      check((await value(night, c.picker)) === '#d4a012', 'the Night preset puts accent #D4A012 back', { selector: c.picker, measured: await value(night, c.picker), expected: '#d4a012' });
    }
    await pointerClick(night, byText(START, 'Continue'));
    await night.until(`!${q(START)}?.open`, 'Night press made', 20_000);
  } else {
    await night.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${sectionOf('Night press')}`, 'home', 20_000);
    await pointerClick(night, `${sectionOf('Night press')}.querySelector('[data-part="settings"]')`);
    await night.until(`${q(SETTINGS)} && ${q(C(SETTINGS).accent)}`, 'settings', 20_000);
    note(`the publication Enter made has accent ${await value(night, C(SETTINGS).accent)}`);
    await typeField(night, C(SETTINGS).accent, '#D4A012');
    await pointerClick(night, q(`${SETTINGS} [data-part="settings-save"]`));
    await night.until(`!${q(SETTINGS)}`, 'settings closed', 20_000);
    // Read the saved accent back.
    await night.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${sectionOf('Night press')}`, 'home', 20_000);
    await pointerClick(night, `${sectionOf('Night press')}.querySelector('[data-part="settings"]')`);
    await night.until(`${q(SETTINGS)} && ${q(C(SETTINGS).accent)}`, 'settings again', 20_000);
    await Bun.sleep(300);
    const kept = await value(night, C(SETTINGS).accent);
    lastShot = `${OUT}/settings-accent-kept-1280.png`;
    await night.screenshot(lastShot);
    check(kept === '#D4A012', 'an accent typed in Settings and saved (unpublished publication) is kept', { selector: C(SETTINGS).accent, measured: kept, expected: '#D4A012' });
    await pointerClick(night, byText(SETTINGS, 'Cancel'));
    await night.until(`!${q(SETTINGS)}`, 'settings closed', 20_000);
  }
  await night.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${sectionOf('Night press')}`, 'home', 20_000);
  await S.newDraft(night);
  await writeRich(night, 'Night picture', 33);
  await openPublishTo(night, 'Night press');
  const link = await signAndPublish(night);
  await S.closePublish(night);
  const opened = await openLink(night, link);
  check(opened.state === 'verified', 'the Night entry verifies', { measured: opened.state, expected: 'verified' });
  const href = await printHref(night);
  check(href === `/print${link.slice(link.indexOf('#'))}`, 'the reader offers Print with the same fragment', { measured: href?.slice(0, 30), expected: '/print#…' });
  await night.send('Page.navigate', { url: `${S.READER}${href}` });
  await night.until(`['ready', 'blocked', 'failed', 'cancelled', 'refused', 'empty'].includes(${q('[data-print-page]')}?.dataset.state)`, '/print to prepare', 45_000);
  const state = await night.evaluate<string>(`${q('[data-print-page]')}.dataset.state`);
  check(state === 'ready', 'print is ready', { measured: state, expected: 'ready' });
  await shots(night, 'print-night', [390, 1280]);
  const images = await night.evaluate<Array<{ width: number; hex: string | null; share: number }>>(`(async () => { ${PRE}
    const out = [];
    for (const i of document.querySelectorAll('svg image')) {
      const src = i.getAttribute('href') ?? i.getAttribute('xlink:href');
      const img = new Image();
      await new Promise((r) => { img.onload = r; img.onerror = r; img.src = src; });
      if (!img.naturalWidth) { out.push({ width: 0, hex: null, share: 0 }); continue; }
      const cv = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
      const d = dominantIn(cx.getImageData(0, 0, cv.width, cv.height).data, '#FFFFFF', 7);
      out.push({ width: img.naturalWidth, ...d });
    }
    return out;
  })()`);
  const picture = images.sort((a, b) => b.width - a.width)[0];
  const want = accentOnPaper('#D4A012');
  check(!!picture?.hex && !near(picture.hex, '#000000', 30), 'the printed picture is not black', { selector: 'svg image pixels', measured: images, expected: 'not #000000' });
  check(ratio(picture?.hex, '#FFFFFF') >= 3, 'the printed picture has 3:1 on white', { selector: 'svg image pixels', measured: `${picture?.hex} at ${ratio(picture?.hex, '#FFFFFF').toFixed(2)}:1`, expected: '>= 3:1' });
  check(near(picture?.hex, want, 3), 'the printed picture is accentOnPaper(#D4A012)', { selector: 'svg image pixels', measured: picture?.hex, expected: want });
  check(night.problems.length === 0, 'no console errors, exceptions or CSP violations in the second browser', { measured: night.problems.slice(0, 6), expected: [] });
} catch (error) {
  check(false, `part 6 stopped: ${error instanceof Error ? error.message : error}`);
} finally {
  night.close();
}

// -------------------------------------------------------------------- 2b
// The look step reached from Publish on the writing page, where the open draft's pictures are known:
// a browser whose only publication is deleted, a draft with a picture, Publish.
part = '2b drag from Publish';
const solo = await launch(9783);
try {
  await size(solo, 1280);
  await S.withPasskey(solo);
  await S.openStudio(solo, '/write', { publication: 'Solo' });
  await S.goHome(solo);
  await pointerClick(solo, `${sectionOf('Solo')}.querySelector('[data-part="settings"]')`);
  await solo.until(`${q(SETTINGS)}`, 'settings', 20_000);
  await pointerClick(solo, q('[data-part="delete-publication"]'));
  const confirm = q('[data-part="delete-publication-confirm"]');
  await solo.until(`${confirm} && !${confirm}.disabled`, 'the delete confirm', 20_000);
  await pointerClick(solo, confirm);
  await solo.until(`!${q(SETTINGS)}`, 'the publication deleted', 20_000);
  const where = await S.studioPage(solo);
  note(`after deleting the only publication Studio shows: ${where}`);
  if (where === 'home') await S.newDraft(solo);
  else if (where !== 'writing') throw new Error(`Studio went to ${where}, not home or writing`);
  await writeRich(solo, 'Solo picture', 41);
  const route = await S.pressPublish(solo);
  check(route === 'start', 'Publish with no publication asks to start one', { measured: route, expected: 'start' });
  await S.newPublication(solo, { name: 'Solo two', until: 'look' });
  const c = C(START);
  const has = await solo.until(q(c.canvas), 'a picture in the preview', 20_000).then(() => true, () => false);
  await solo.until(`(() => { const c = ${q(c.canvas)}; return !!c && c.width > 50; })()`, 'the picture drawn', 10_000).catch(() => {});
  lastShot = `${OUT}/start-from-publish-1280.png`;
  await solo.screenshot(lastShot);
  check(has, 'the look step reached from Publish on the writing page shows the draft\'s picture', { selector: c.canvas, measured: has, expected: true });
  if (has) {
    await dragRule(solo, c, true, 'publish-start');
    await shots(solo, 'start-from-publish', [390]);
  }
  check(solo.problems.length === 0, 'no console errors, exceptions or CSP violations in the third browser', { measured: solo.problems.slice(0, 6), expected: [] });
} catch (error) {
  lastShot = `${OUT}/part2b-stopped.png`;
  await solo.screenshot(lastShot).catch(() => {});
  check(false, `part 2b stopped: ${error instanceof Error ? error.message : error}`);
} finally {
  solo.close();
}

const hashAfter = (await Bun.file(process.env['PREVIEW_LOG'] ?? '/tmp/manifest-preview-watch.log').text().catch(() => '')).trim().split('\n').slice(-1)[0] ?? '';
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
writeFileSync(`${OUT}/results.json`, JSON.stringify({ evidence: LABEL, preview: { before: hashBefore, after: hashAfter }, passed, failed: failed.length, results, notes, skipped, order }, null, 2));
writeFileSync(`${OUT}/strings.json`, JSON.stringify(strings, null, 2));
console.log(`\nlook: ${passed} passed, ${failed.length} failed (${LABEL}). Preview before: ${hashBefore}; after: ${hashAfter}. Screenshots and results in ${OUT}`);
for (const line of skipped) console.log(`not run: ${line}`);
process.exit(failed.length ? 1 : 0);
