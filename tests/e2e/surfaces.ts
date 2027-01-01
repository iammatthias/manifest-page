// Design language 5, "Daylight" (packages/brand/README.md), on the real pages of a running build, in
// headless Chromium over CDP with its virtual authenticator (test-only; no real passkey).
//
//   1. Every screen, light and dark, at 390 and 1280 (1x), into OUT/screens: the public pages, the brand
//      kit, Studio's gate, naming, writing page, look, Publish and Published, home and its menu, Passkeys,
//      Restore and Delete, and an issue in a dark, accented look on /read (and its menu) and /print.
//   2. The states strip: a primary, a secondary, a bar and its controls, a field, a field's bar and a
//      segmented view at rest, hover, press, focus and disabled, in light, dark and forced colors (2x),
//      built from the kit's own classes on Studio home, into OUT/states-*.png.
//   3. The rules, read from computed styles (CHECK=0 skips them, for a run against an older build):
//      - nothing a bar holds draws its own edge, at rest, under the pointer or pressed (the writing page,
//        Studio home, every kind of bar in the strip);
//      - every label is 4.5:1 on every colour of the fill behind it, in every state and both schemes;
//      - the primary is gold with an edge 3:1 on the ground, alone and in a bar, at rest, under the
//        pointer and pressed; a chosen view is ink;
//      - a secondary is a flat plate with no shadow, faint on the ground, that deepens under the pointer
//        and again when pressed;
//      - a field's and a field's bar's edge is 3:1 against the ground and the field's fill, turns ink with
//        focus, and draws no ring; every other focus ring is 3:1 against the ground;
//      - forced colors: every part draws a real border, and the primary's is wider than a secondary's;
//      - the lockup: its words in the loaded Fraunces, the wordmark 500, the label (Docs, Studio) 400 at
//        the wordmark's size in title case, muted, and hidden at 390.
//   No sideways overflow at either width, and no console error or CSP violation.
//
//   BASE_PORT=… CDP_PORT_OFFSET=… CHROME_PATH=… OUT=dir bun tests/e2e/surfaces.ts
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { openLink } from './reader';
import * as S from './studio';

const OUT = process.env['OUT'] ?? join(import.meta.dir, 'out', 'surfaces');
const CHECK = process.env['CHECK'] !== '0';
mkdirSync(join(OUT, 'screens'), { recursive: true });
const WIDTHS = [390, 1280] as const;
const HEIGHT: Record<number, number> = { 390: 844, 1280: 900 };
const SCHEMES = ['light', 'dark'] as const;
const problems: string[] = [];
let passed = 0;
const check = (ok: boolean, label: string) => {
  if (ok) passed++;
  else problems.push(label);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
};

const capture = async (tab: Tab, path: string, clip: { x: number; y: number; width: number; height: number }, scale = 1) => {
  const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale } });
  await Bun.write(path, Buffer.from(data, 'base64'));
};

/** One screen in both schemes at both widths. `before` runs after each resize (to reopen a menu, scroll). */
async function shoot(tab: Tab, name: string, before?: () => Promise<void>) {
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width], deviceScaleFactor: 1, mobile: width < 600 });
      await Bun.sleep(350);
      await before?.();
      await Bun.sleep(250);
      const wide = await tab.evaluate<number>('document.documentElement.scrollWidth - innerWidth');
      check(wide <= 0, `${name}, ${scheme}, ${width}: no sideways overflow (${wide})`);
      await capture(tab, join(OUT, 'screens', `${name}-${scheme}-${width}.png`), { x: 0, y: await tab.evaluate<number>('scrollY'), width, height: HEIGHT[width]! });
    }
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log(`shot ${name}`);
}

/**
 * The lockup in the header (README, Marks), at 1280 and at 390: the wordmark in Fraunces 500 with ".page"
 * muted, drawn in the loaded Fraunces (a fallback serif looks plausible in a screenshot); the label, where
 * the surface has one, in Fraunces 400 at the wordmark's size, title case, muted, and hidden on a phone.
 */
async function lockupCheck(tab: Tab, where: string, label: string | null) {
  const read = () =>
    tab.evaluate<{ family: string; weight: string; size: string; ink: string; tld: string; loaded: boolean; label: { text: string; family: string; weight: string; size: string; transform: string; color: string; drawn: boolean } | null }>(`(() => {
      const word = document.querySelector('.mp-shell-header .mp-wordmark');
      const w = getComputedStyle(word);
      const s = word.querySelector('.mp-surface');
      const l = s && getComputedStyle(s);
      return {
        family: w.fontFamily, weight: w.fontWeight, size: w.fontSize, ink: w.color, tld: getComputedStyle(word.querySelector('.mp-wordmark-tld')).color,
        loaded: [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Fraunces Variable' && f.status === 'loaded') && document.fonts.check(w.fontWeight + ' ' + w.fontSize + ' ' + w.fontFamily),
        label: s && { text: s.textContent, family: l.fontFamily, weight: l.fontWeight, size: l.fontSize, transform: l.textTransform, color: l.color, drawn: s.getClientRects().length > 0 },
      };
    })()`);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const wide = await read();
  check(/^"?Fraunces Variable/.test(wide.family) && wide.weight === '500' && wide.size === '20px' && wide.loaded, `${where}: the wordmark is Fraunces 500 at 20px, and Fraunces is loaded (${wide.family}, ${wide.weight}, ${wide.size}, loaded ${wide.loaded})`);
  check(wide.tld !== wide.ink, `${where}: ".page" is muted (${wide.tld} against ${wide.ink})`);
  if (label === null) check(wide.label === null, `${where}: the lockup has no surface label`);
  else {
    const l = wide.label;
    check(!!l && l.text === label && l.family === wide.family && l.weight === '400' && l.size === wide.size && l.transform === 'none' && l.color === wide.tld && l.drawn, `${where}: the label is "${label}" in Fraunces 400 at the wordmark's size, title case, muted (${JSON.stringify(l)})`);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    check((await read()).label?.drawn === false, `${where}: the label is hidden at 390`);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  }
}

/** Colour arithmetic in the page: WCAG contrast of computed colours, fills read from a gradient's stops. */
const COLOUR = `
  const rgba = (text) => { const m = /rgba?\\(([\\d.]+),? ([\\d.]+),? ([\\d.]+)(?:,? \\/? ?([\\d.]+))?\\)/.exec(text); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null; };
  const colours = (text) => [...String(text).matchAll(/rgba?\\([^)]*\\)/g)].map((m) => rgba(m[0]));
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const own = (el, pseudo) => { const cs = getComputedStyle(el, pseudo); return [...colours(cs.backgroundImage), ...colours(cs.backgroundColor)].filter((c) => c[3] > 0); };
  /* The colours behind a part: its own fill (on ::before for a corner control or a tool), composited over what it lies on. */
  const behind = (el) => {
    const pseudo = el.matches('.mp-corner-button, .mp-corner-control, .mp-tool, .mp-icon-button, .mp-pill-button') ? '::before' : null;
    const mine = [...(pseudo ? own(el, pseudo) : []), ...own(el, null)];
    if (mine.length && mine.every((c) => c[3] === 1)) return mine;
    const under = el.parentElement ? behind(el.parentElement) : [rgba(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1]];
    if (!mine.length) return under;
    return mine.flatMap((c) => (c[3] === 1 ? [c] : under.map((u) => over(c, u))));
  };
`;

const page = <T>(tab: Tab, body: string) => tab.evaluate<T>(`(() => { ${COLOUR} return (${body}); })()`);

/** Every kind of bar: the header's two, the footer's, a segmented view, the tool pill, a field's bar. */
const BARS = '.mp-shell-start, .mp-shell-end, .mp-shell-footer > .mp-shell-inner, .mp-segmented, .mp-pill, .mp-inline-form';
const BAR_PARTS = `:is(${BARS}) :is(button, a, label)`;
/** What a bar holds, and its ::before, must draw no shadow and no visible border: the bar owns the one edge. The primary's gold keeps its own inset edge, which is part of its fill. */
const DOUBLED = `(() => {
  const visible = (cs, side) => cs['border' + side + 'Style'] !== 'none' && parseFloat(cs['border' + side + 'Width']) > 0 && !/rgba\\([^)]*, 0\\)$|transparent/.test(cs['border' + side + 'Color']);
  const out = [];
  for (const bar of document.querySelectorAll(${JSON.stringify(BARS)})) {
    if (!bar.getClientRects().length) continue;
    for (const el of bar.querySelectorAll('button, a, label, input')) {
      // A field in its bar is the bar's own slot; a disabled part's dashed edge is the one line it may draw.
      if (el.matches('.mp-inline-form > .mp-input, :disabled, [aria-disabled="true"], label:has(> input:disabled)')) continue;
      for (const pseudo of [null, '::before']) {
        const cs = getComputedStyle(el, pseudo);
        const edge = ['Top', 'Right', 'Bottom', 'Left'].some((s) => visible(cs, s));
        const drawn = !(el.matches('.mp-button-primary, .mp-corner-primary') && /inset/.test(cs.boxShadow)) && cs.boxShadow !== 'none' && cs.boxShadow.split(/,(?![^(]*\\))/).some((one) => !/rgba\\([^)]*, 0\\)|transparent/.test(one) && /[1-9]/.test(one.replace(/rgba?\\([^)]*\\)/, '')));
        if (drawn || edge) out.push((el.getAttribute('aria-label') || el.textContent.trim() || el.className).slice(0, 24) + (pseudo ?? '') + (edge ? ' border' : ' shadow'));
      }
    }
  }
  return [...new Set(out)];
})()`;

async function doubledCheck(tab: Tab, where: string) {
  if (!CHECK) return;
  await tab.send('DOM.enable');
  await tab.send('CSS.enable');
  const { root } = await tab.send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: BAR_PARTS });
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    const found: string[] = [];
    for (const state of ['rest', 'hover', 'pressed'] as const) {
      if (state === 'hover') for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
      if (state === 'pressed') await tab.evaluate(`document.querySelectorAll(${JSON.stringify(BAR_PARTS)}).forEach((e) => e.setAttribute('data-pressed', ''))`);
      await Bun.sleep(250);
      for (const offender of await tab.evaluate<string[]>(DOUBLED)) found.push(`${state}: ${offender}`);
      for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
      await tab.evaluate(`document.querySelectorAll('[data-pressed]').forEach((e) => e.removeAttribute('data-pressed'))`);
    }
    check(found.length === 0 && nodeIds.length > 0, `${where}, ${scheme}: none of the ${nodeIds.length} parts in its bars draws its own edge${found.length ? `: ${found.join('; ')}` : ''}`);
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
}

/**
 * The states strip, built on Studio home (kit.css, shell.css and studio.css) from the kit's own classes.
 * Hover and focus are forced with CSS.forcePseudoState, press with data-pressed (what showPress sets).
 */
const STATES = ['rest', 'hover', 'press', 'focus', 'disabled'] as const;
const STRIP_CSS = `
html.sx-strip-on body > :not(#sx-strip) { display: none !important; }
#sx-strip { display: grid; gap: 20px; width: max-content; padding: 28px 32px 32px; background: var(--mp-ground); color: var(--mp-ink); font: 500 13px / 1.2 system-ui, sans-serif; }
#sx-strip .sx-head, #sx-strip .sx-row { display: grid; grid-template-columns: 84px repeat(5, 252px); align-items: center; column-gap: 16px; }
#sx-strip .sx-head > span, #sx-strip .sx-label { color: var(--mp-ink-muted); }
#sx-strip .sx-cell { display: flex; align-items: center; min-height: 64px; }
#sx-strip .sx-bar { width: auto; height: auto; padding: 0; }
#sx-strip .sx-bar > .mp-shell-inner { width: auto; max-width: none; margin: 0; }
#sx-strip .mp-input { width: 210px; }
#sx-strip .sx-form { width: 236px; }`;
const STRIP_MARKUP = `(() => {
  const states = ${JSON.stringify(STATES)};
  const cell = (state, html) => '<div class="sx-cell" data-state="' + state + '">' + html + '</div>';
  const disabled = (state) => (state === 'disabled' ? ' disabled' : '');
  const rows = [
    ['Primary', (s) => '<button class="mp-button mp-button-primary sx-target" data-kind="primary"' + disabled(s) + '>Publish</button>'],
    ['Secondary', (s) => '<button class="mp-button sx-target" data-kind="secondary"' + disabled(s) + '>Cancel</button>'],
    ['Bar', (s) => '<header class="mp-shell-header sx-bar"><div class="mp-shell-inner"><div class="mp-shell-end"><button class="mp-corner-control sx-target" data-kind="in-bar"' + disabled(s) + '>Writing</button><button class="mp-corner-control mp-corner-primary sx-target" data-kind="primary-in-bar"' + disabled(s) + '>Publish</button></div></div></header>'],
    ['Field', (s) => '<input class="mp-input sx-target" data-kind="field" value="Field Notes" aria-label="Name"' + disabled(s) + '>'],
    ["Field's bar", (s) => '<div class="mp-inline-form sx-form" data-kind="fields-bar"><input class="mp-input sx-target" value="example.com" aria-label="Link"' + disabled(s) + '><button class="mp-button sx-target" data-kind="in-field-bar"' + disabled(s) + '>Add</button><button class="mp-button mp-button-primary sx-target" data-kind="primary-in-field-bar"' + disabled(s) + '>Open</button></div>'],
    ['Segmented', (s) => '<div class="mp-segmented" role="radiogroup" aria-label="View"><label class="sx-target" data-kind="view"><input type="radio" name="v-' + s + '"' + disabled(s) + '>Sheet</label><label data-kind="chosen-view"><input type="radio" name="v-' + s + '" checked' + disabled(s) + '>Pages</label><label class="sx-target" data-kind="view"><input type="radio" name="v-' + s + '"' + disabled(s) + '>Plot</label></div>'],
  ];
  const strip = document.createElement('section');
  strip.id = 'sx-strip';
  strip.className = 'mp-app';
  strip.innerHTML = '<div class="sx-head"><span></span>' + states.map((s) => '<span>' + s + '</span>').join('') + '</div>' + rows.map(([label, draw]) => '<div class="sx-row"><span class="sx-label">' + label + '</span>' + states.map((s) => cell(s, draw(s))).join('') + '</div>').join('');
  document.body.prepend(strip);
  document.documentElement.classList.add('sx-strip-on');
})()`;

type Part = { state: string; kind: string; text: string; fills: number[][]; labelWorst: number; inkWorst: number; outline: { style: string; width: number; colour: number[] | null }; border: { style: string; width: number; colour: number[] | null }; fieldFill: number[] | null; shadow: string; image: string; edgeOnGround: number | null };

/** What each part of the strip draws, from computed styles. */
const READ_STRIP = `[...document.querySelectorAll('#sx-strip [data-kind]')].map((el) => {
  const state = el.closest('[data-state]').dataset.state;
  const pseudo = el.matches('.mp-corner-button, .mp-corner-control') ? '::before' : null;
  const cs = getComputedStyle(el);
  const box = el.matches('[data-kind="view"], [data-kind="chosen-view"]') ? el : el;
  const surface = pseudo ? getComputedStyle(el, pseudo) : cs;
  const fills = behind(el);
  const ground = rgba(getComputedStyle(document.getElementById('sx-strip')).backgroundColor);
  const text = rgba(cs.color);
  const edge = /inset/.test(surface.boxShadow) ? colours(surface.boxShadow)[0] : null;
  const edgeCs = el.matches('[data-kind="fields-bar"]') ? cs : surface;
  return {
    state, kind: el.dataset.kind, text: el.textContent.trim(),
    fills,
    labelWorst: Math.min(...fills.map((f) => ratio(text, f))),
    inkWorst: Math.min(...fills.map((f) => ratio(f, ground))),
    outline: { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), colour: rgba(cs.outlineColor) },
    border: { style: edgeCs.borderTopStyle, width: parseFloat(edgeCs.borderTopWidth), colour: rgba(edgeCs.borderTopColor) },
    fieldFill: own(el, null)[0] ?? null,
    shadow: surface.boxShadow,
    image: surface.backgroundImage,
    edgeOnGround: edge ? ratio(edge, ground) : null,
  };
})`;

async function strip(tab: Tab) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false });
  await tab.send('Page.reload');
  await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded' && document.querySelector('[data-part="home"]')?.getAttribute('aria-busy') === 'false'`, 'Studio home');
  await tab.evaluate(`(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync(${JSON.stringify(STRIP_CSS)}); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; })()`);
  await tab.evaluate(STRIP_MARKUP);
  await doubledCheck(tab, 'the states strip (every kind of bar)');
  await tab.send('DOM.enable');
  await tab.send('CSS.enable');
  const { root } = await tab.send('DOM.getDocument', { depth: -1 });
  const force = async (state: string, pseudo: string[], selector = '.sx-target') => {
    const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: `#sx-strip .sx-cell[data-state="${state}"] ${selector}` });
    for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: pseudo });
  };
  await force('hover', ['hover']);
  await force('focus', ['focus', 'focus-visible']);
  // A field's bar shows its field's focus through :focus-within and :has(:focus); a view shows its radio's through :has(:focus-visible).
  await force('focus', ['focus-within'], '.sx-form');
  await force('focus', ['focus', 'focus-visible'], '.mp-segmented > label > input');
  await tab.evaluate(`document.querySelectorAll('#sx-strip [data-state="press"] .sx-target').forEach((e) => e.setAttribute('data-pressed', ''))`);
  for (const mode of ['light', 'dark', 'forced'] as const) {
    await tab.send('Emulation.setEmulatedMedia', { features: mode === 'forced' ? [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'forced-colors', value: 'active' }] : [{ name: 'prefers-color-scheme', value: mode }, { name: 'forced-colors', value: 'none' }] });
    await Bun.sleep(400);
    const r = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.getElementById('sx-strip').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await capture(tab, join(OUT, `states-${mode}.png`), r, 1);
    if (CHECK) strip_rules(mode, await page<Part[]>(tab, READ_STRIP));
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  console.log('shot states');
}

/** Language 4's rules over what the strip draws in one mode. */
function strip_rules(mode: 'light' | 'dark' | 'forced', parts: Part[]) {
  const at = (kind: string, state: string) => parts.filter((p) => p.kind === kind && p.state === state);
  const one = (kind: string, state: string) => at(kind, state)[0]!;
  const f = (n: number) => n.toFixed(2);
  if (mode === 'forced') {
    // The kit draws a real border on every part here; the system colours carry the rest.
    for (const kind of ['primary', 'secondary', 'in-field-bar', 'primary-in-field-bar', 'field', 'fields-bar']) {
      const b = one(kind, 'rest').border;
      check(b.style !== 'none' && b.width > 0 && !!b.colour && b.colour[3] > 0, `forced colors: ${kind} draws a real border (${b.style} ${b.width}px)`);
    }
    check(one('primary', 'rest').border.width > one('secondary', 'rest').border.width, `forced colors: the primary's border is wider than a secondary's (${one('primary', 'rest').border.width} > ${one('secondary', 'rest').border.width})`);
    return;
  }
  // Labels on every colour of the fill behind them.
  for (const p of parts) check(p.labelWorst >= 4.5, `${mode}: ${p.kind} "${p.text}" ${p.state}: its label is ${f(p.labelWorst)}:1 on its fill, at least 4.5`);
  // The primary is gold, alone and in a bar, in every state but disabled, and its edge is 3:1 on the ground. A chosen view is ink.
  const gold = (c: number[]) => c[0]! > c[1]! && c[1]! > c[2]! + 80;
  for (const kind of ['primary', 'primary-in-bar', 'primary-in-field-bar'])
    for (const state of ['rest', 'hover', 'press', 'focus'])
      for (const p of at(kind, state)) check(p.fills.length > 0 && p.fills.every(gold) && (p.edgeOnGround ?? 0) >= 3, `${mode}: ${kind} ${state} is gold with an edge ${f(p.edgeOnGround ?? 0)}:1 on the ground (rgb ${p.fills[0]?.slice(0, 3).join(' ')})`);
  for (const state of ['rest', 'hover', 'press', 'focus']) for (const p of at('chosen-view', state)) check(p.inkWorst >= 4.5, `${mode}: a chosen view ${state} is an ink fill (${f(p.inkWorst)}:1 against the ground)`);
  // Disabled is no fill: its label sits on the ground.
  for (const kind of ['primary', 'secondary']) check(one(kind, 'disabled').inkWorst < 1.1 && one(kind, 'disabled').border.style === 'dashed' && one(kind, 'disabled').shadow === 'none', `${mode}: a disabled ${kind} has no fill, no edge of its own and a dashed border`);
  // A plate: flat, no shadow, faint on the ground; it deepens under the pointer and again when pressed.
  const sec = (state: string) => one('secondary', state);
  check(sec('rest').image === 'none' && sec('rest').shadow === 'none' && sec('rest').inkWorst > 1.02 && sec('rest').inkWorst < 1.35, `${mode}: a secondary at rest is a flat plate with no shadow, faint on the ground (${f(sec('rest').inkWorst)}:1)`);
  check(sec('hover').inkWorst > sec('rest').inkWorst && sec('press').inkWorst > sec('hover').inkWorst && sec('press').shadow === 'none', `${mode}: the plate deepens under the pointer and again when pressed (${f(sec('rest').inkWorst)}, ${f(sec('hover').inkWorst)}, ${f(sec('press').inkWorst)})`);
  // A field and a field's bar: a solid 3:1 edge on the ground and on the field's fill, ink with focus, no ring.
  const ground = one('field', 'rest').fills.length ? null : null;
  void ground;
  for (const kind of ['field', 'fields-bar']) {
    const rest = one(kind, 'rest');
    const focus = one(kind, 'focus');
    const fill = rest.fieldFill!;
    const groundColour = mode === 'light' ? [245, 246, 247, 1] : [17, 20, 26, 1];
    const edgeOn = (p: Part, c: number[]) => ratio(p.border.colour!, c);
    check(rest.border.style === 'solid' && edgeOn(rest, groundColour) >= 3 && edgeOn(rest, fill) >= 3, `${mode}: a ${kind}'s edge is solid and 3:1 (${f(edgeOn(rest, groundColour))} on the ground, ${f(edgeOn(rest, fill))} on its fill)`);
    check(edgeOn(focus, fill) > edgeOn(rest, fill) && edgeOn(focus, groundColour) >= 3, `${mode}: with focus a ${kind}'s edge darkens toward ink (${f(edgeOn(focus, fill))}:1)`);
  }
  check(one('field', 'focus').outline.style === 'none' || one('field', 'focus').outline.width === 0, `${mode}: a field takes no focus ring`);
  // Every other part's ring is 3:1 against the ground it is drawn on.
  for (const kind of ['primary', 'secondary', 'in-bar', 'primary-in-bar']) {
    const o = one(kind, 'focus').outline;
    const groundColour = mode === 'light' ? [245, 246, 247, 1] : [17, 20, 26, 1];
    check(o.style !== 'none' && o.width >= 2 && !!o.colour && ratio(o.colour, groundColour) >= 3, `${mode}: ${kind}'s focus ring is ${o.width}px and ${o.colour ? f(ratio(o.colour, groundColour)) : '-'}:1 on the ground`);
  }
}

const ratio = (a: number[], b: number[]) => {
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

const tab = await launch(9497);
const FILES = mkdtempSync(join(tmpdir(), 'manifest-surfaces-'));
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const [name, path] of [['reader-home', '/'], ['docs', '/docs/publish'], ['about', '/about'], ['privacy', '/privacy'], ['contact', '/contact'], ['missing', '/not-a-page'], ['brand-kit', '/brand']] as const) {
    await tab.send('Page.navigate', { url: S.READER + path });
    await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded'`, path);
    if (CHECK && name !== 'brand-kit') await lockupCheck(tab, name, name === 'docs' ? 'Docs' : null);
    await shoot(tab, name);
  }

  await S.withPasskey(tab);
  await syntheticLargeBlob(tab);
  await S.openGate(tab);
  await tab.until(`document.fonts.status === 'loaded'`, 'the fonts on the gate');
  if (CHECK) await lockupCheck(tab, 'the gate', 'Studio');
  await shoot(tab, 'gate');
  await S.enter(tab, { publication: null });
  await shoot(tab, 'naming');
  await S.nameFirst(tab);
  // Long enough that the writing runs under the tool pill, and scrolled so it passes under the header's bars.
  const LINE = 'The last boat left at six. We watched it go from the wall, and then the harbour was ours: the gulls, the ropes, the one lamp at the end of the pier. ';
  await S.writeDraft(tab, { title: 'Last boat', body: LINE.repeat(24).trim() });
  const settle = async () => {
    await tab.evaluate(`document.activeElement?.blur()`);
    // The bars step back while typing and come back once the pointer travels (corner.ts).
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 600 });
    await tab.until(`!document.querySelector('[data-receded]')`, 'the bars to come back');
    await tab.evaluate(`scrollTo(0, 0); (document.scrollingElement.scrollHeight > innerHeight + 200) && scrollTo(0, 120)`);
  };
  await settle();
  await shoot(tab, 'writing', settle);
  await doubledCheck(tab, 'the writing page');

  // The look: shown in the default look, then made dark with a cover in a saturated accent, which /read and /print show.
  await S.openLook(tab);
  await shoot(tab, 'settings');
  const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
  const select = async (part: string, to: string) => {
    await tab.evaluate(`(() => { const s = ${S.q(`${SETTINGS} select[data-part="${part}"]`)}; s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await Bun.sleep(200);
  };
  await S.pointerClick(tab, S.q(`${SETTINGS} input[value="night"]`));
  await select('layout', 'cover');
  await tab.evaluate(`(() => { const f = ${S.q(`${SETTINGS} input[data-part="accent"]`)}; f.focus(); f.select(); })()`);
  await tab.type('#D4301A');
  await tab.press('Tab');
  await Bun.sleep(200);
  await S.pointerClick(tab, S.q(`${SETTINGS} [data-part="settings-save"]`));
  await tab.until(`!${S.q(SETTINGS)}?.open`, 'the settings to close', 15_000);

  const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
  await S.pressPublish(tab);
  const sign = S.byText(PUBLISH, 'Sign and publish');
  const readFirst = S.byText(PUBLISH, 'Check passkey');
  await tab.until(`(${sign} && !${sign}.disabled) || (${readFirst} && !${readFirst}.disabled)`, 'the publish sheet', 20_000);
  if (await tab.evaluate<boolean>(`!!${readFirst}`)) {
    await S.pointerClick(tab, readFirst);
    await tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish"', 20_000);
  }
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'publish');
  await S.pointerClick(tab, sign);
  await tab.until(`${S.q(`${PUBLISH} [data-part="copy-status"]`)} || ${S.q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const link = await tab.evaluate<string>(`${S.byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
  if (!link) throw new Error('no link after publishing');
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'published');
  await S.closePublish(tab);

  // The menu is placed when it opens, so it is opened again at each width.
  const openMenu = async () => {
    if (await tab.evaluate<boolean>(`!!${S.q(S.ACCOUNT)}?.matches(':popover-open')`)) {
      await tab.press('Escape');
      await tab.until(`!${S.q(S.ACCOUNT)}?.matches(':popover-open')`, 'the account menu to close');
    }
    await S.pointerClick(tab, S.q('[data-part="account"]'));
    await tab.until(`${S.q(S.ACCOUNT)}?.matches(':popover-open')`, 'the account menu');
    await Bun.sleep(300);
  };
  await shoot(tab, 'studio-home');
  await shoot(tab, 'studio-home-menu', openMenu);
  await tab.press('Escape');
  await doubledCheck(tab, 'Studio home');

  const closeDialog = async (dialog: string) => {
    const close = S.q(`${dialog} .mp-dialog-close`);
    if (await tab.evaluate<boolean>(`!!${close}`)) await S.pointerClick(tab, close);
    else await S.pointerClick(tab, S.byText(dialog, 'Cancel'));
    await tab.until(`!${S.q(dialog)}?.open`, `${dialog} to close`, 10_000);
  };
  await S.pointerClick(tab, S.q(`${S.ACCOUNT} [data-part="passkeys"]`));
  await tab.until(`${S.q(S.PASSKEYS)}?.open && !!${S.q(`${S.PASSKEYS} [data-part="passkey-list"]`)}`, 'Passkeys', 15_000);
  await shoot(tab, 'passkeys');
  await closeDialog(S.PASSKEYS);

  // Restore needs a backup to show its dialog.
  const directory = mkdtempSync(join(FILES, 'download-'));
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await S.pointerClick(tab, S.q(`${S.ACCOUNT} [data-part="back-up"]`));
  await tab.until(`/^Saved .+\\.manifest-project\\.$/.test(${S.q('[data-part="home-note"]')}?.textContent.trim() ?? '')`, 'the backup', 20_000);
  const saved = (await S.textOf(tab, '[data-part="home-note"]')).slice('Saved '.length, -1);
  for (let attempt = 0; attempt < 100 && !readdirSync(directory).includes(saved); attempt++) await Bun.sleep(50);
  await S.pointerClick(tab, S.q(`${S.ACCOUNT} [data-part="restore"]`));
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [join(directory, saved)] });
  const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
  await tab.until(`${S.q(RESTORE)}?.open`, 'the restore dialog', 15_000);
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'restore');
  await closeDialog(RESTORE);

  const DELETE = 'dialog[aria-labelledby="mp-delete-account-title"]';
  await S.pointerClick(tab, S.q(`${S.ACCOUNT} [data-part="delete-account"]`));
  await tab.until(`${S.q(DELETE)}?.open`, 'the Delete account dialog');
  await Bun.sleep(500);
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'delete-account');
  await closeDialog(DELETE);

  await strip(tab);

  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await openLink(tab, link);
  await Bun.sleep(400);
  await shoot(tab, 'read-issue');
  const openMore = async () => {
    if (await tab.evaluate<boolean>(`!!${S.q('#mr-more-menu')}?.matches(':popover-open')`)) {
      await tab.press('Escape');
      await tab.until(`!${S.q('#mr-more-menu')}?.matches(':popover-open')`, 'the More menu to close');
    }
    await tab.evaluate(`${S.q('.mr-actions [aria-label="More"]')}.click()`);
    await tab.until(`${S.q('#mr-more-menu')}?.matches(':popover-open')`, 'the More menu');
  };
  await shoot(tab, 'read-menu', openMore);
  const print = await tab.evaluate<string>(`${S.q('#mr-more-menu a[href^="/print"]')}.href`);
  await tab.send('Page.navigate', { url: print });
  await tab.until(`document.readyState === 'complete' && !!document.querySelector('.mp-segmented')`, 'the print page', 30_000);
  await Bun.sleep(800);
  await shoot(tab, 'print');
  await doubledCheck(tab, 'the print page');

  // The missing page answers 404 on purpose; that is the one problem expected.
  const seen = tab.problems.filter((problem) => !problem.includes('/not-a-page'));
  check(seen.length === 0, `no console error, exception or CSP violation${seen.length ? `: ${seen.join(' | ')}` : ''}`);
} finally {
  tab.close();
}
console.log(`${passed} checks passed${problems.length ? `, ${problems.length} failed` : ''}; pictures in ${OUT}`);
if (problems.length) {
  console.log(`FAIL surfaces\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('PASS surfaces');
