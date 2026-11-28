// The study's script: the product's own press under a finger, the language and scheme switches, the tools'
// on and off, and a count of what each language draws on its screens.
import { showPress } from '../../../packages/brand/src/press';

showPress(document);

type Scheme = 'device' | 'light' | 'dark';
const LANGS = ['now', '1', '2', '3'] as const;
type Lang = (typeof LANGS)[number];
const html = document.documentElement;
const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
};

function applyScheme(scheme: Scheme) {
  // The product's switch is data-theme (tokens.css); the meta tells the browser's own parts.
  if (scheme === 'device') html.removeAttribute('data-theme');
  else html.setAttribute('data-theme', scheme);
  if (meta) meta.content = scheme === 'device' ? 'light dark' : scheme;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scheme"]')) input.checked = input.value === scheme;
}

/** The screen at the top of the window (under the sticky bar), and how far down the window its frame starts. */
function screenInView(): { key: string; top: number } | null {
  const bar = document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0;
  const frame = [...document.querySelectorAll<HTMLElement>('.lang:not([hidden]) .frame')].find((f) => f.getBoundingClientRect().bottom > bar + 40);
  return frame ? { key: frame.dataset['screen']!, top: frame.getBoundingClientRect().top } : null;
}

/** Shows one language. The screen that was at the top of the window stays exactly where it was. */
function applyLang(lang: Lang) {
  const anchor = screenInView();
  for (const section of document.querySelectorAll<HTMLElement>('.lang')) section.hidden = section.dataset['for'] !== lang;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="lang"]')) input.checked = input.value === lang;
  if (anchor && scrollY > 0) {
    const same = document.querySelector<HTMLElement>(`.lang:not([hidden]) .frame[data-screen="${anchor.key}"]`);
    if (same) window.scrollBy(0, same.getBoundingClientRect().top - anchor.top);
  }
  count(lang);
}

// ---------- what a language draws, counted from the browser's computed styles ----------

/** The kind of part an element is: its first kit class, and for a bar its header or footer. */
function kindOf(element: Element): string {
  if (element.matches('.mp-shell-inner')) return element.parentElement?.matches('[data-bare]') ? 'floating bar' : element.parentElement?.matches('.mp-shell-footer') ? 'footer bar' : 'header bar';
  if (element.matches('.presets')) return 'preset row';
  const kit = [...element.classList].find((name) => name.startsWith('mp-') && name !== 'mp-button-primary' && name !== 'mp-corner-primary');
  return kit ?? element.tagName.toLowerCase();
}

const px = (value: string) => Math.round(parseFloat(value) * 10) / 10;

/** Distinct values drawn on the screens: publication faces (their own look) and hidden parts are left out. */
function count(lang: Lang) {
  const holder = document.querySelector<HTMLElement>(`.lang[data-for="${lang}"]`);
  const out = holder?.querySelector<HTMLElement>('[data-counts]');
  if (!holder || !out) return;
  const surfaces = new Set<string>();
  const radii = new Set<string>();
  const shadows = new Set<string>();
  const lines = new Set<string>();
  const sizes = new Set<number>();
  const weights = new Set<string>();
  const icons = new Set<string>();
  const marks = new Set<string>();
  const deep = new Set<string>();
  for (const element of holder.querySelectorAll<HTMLElement>('.screen *')) {
    if (element.closest('.s-scrim')) continue;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    const style = getComputedStyle(element);
    // A part one pixel thick with a fill is a drawn line (a menu's separator, the tool pill's divider).
    if (box.width <= 1 || box.height <= 1) {
      if (!/rgba\(0, 0, 0, 0\)|transparent/.test(style.backgroundColor) && !element.matches('.mp-visually-hidden')) lines.add(`${Math.round(Math.min(box.width, box.height))}px rule`);
      continue;
    }
    if (style.visibility === 'hidden') continue;
    // A publication's own page (the reader's sheet) draws its arch in its own look, so it is not counted.
    if (element.matches('svg.mp-mark') && !element.closest('.mr-sheet')) marks.add(`${px(String(box.width))}`);
    if (element.closest('.mp-pub') && !element.matches('.mp-pub')) continue;
    if (element.matches('svg.mp-icon')) icons.add(`${px(String(box.width))}`);
    const layers = [style, getComputedStyle(element, '::before')];
    for (const layer of layers) {
      // A publication's ground is its own look, not the language's.
      const bg = layer.backgroundColor;
      if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg) && !element.matches('.mp-pub')) surfaces.add(bg);
      if (layer.borderTopLeftRadius !== '0px' && layer.content !== 'none') radii.add(layer.borderTopLeftRadius);
      if (layer.boxShadow !== 'none' && layer.content !== 'none') {
        shadows.add(`${layer.boxShadow.replace(/rgba?\([^)]*\)/g, 'c').split(',').length} layers`);
        // A kind of part that stands or is carved at rest: some shadow has an offset or a blur.
        if (/(^|[ ,(])-?[1-9][\d.]*px/.test(layer.boxShadow.replace(/rgba?\([^)]*\)/g, ''))) deep.add(kindOf(element));
      }
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const width = layer[`border${side}Width`];
        const color = layer[`border${side}Color`];
        if (layer[`border${side}Style`] !== 'none' && width !== '0px' && !/rgba\([^)]*, 0\)|transparent/.test(color) && layer.content !== 'none') lines.add(`${width} ${layer[`border${side}Style`]}`);
      }
    }
    if (element.childNodes.length && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) {
      sizes.add(px(style.fontSize));
      weights.add(style.fontWeight);
    }
  }
  const part = (n: number, one: string, many: string) => `<b>${n}</b> ${n === 1 ? one : many}`;
  out.innerHTML = [
    part(deep.size, 'kind of part with depth', 'kinds of part with depth'),
    part(surfaces.size, 'colour fill', 'colour fills'),
    part(radii.size, 'corner', 'corners'),
    part(shadows.size, 'shadow recipe', 'shadow recipes'),
    part(lines.size, 'line', 'lines'),
    part(sizes.size, 'type size', 'type sizes'),
    part(weights.size, 'weight', 'weights'),
    part(icons.size, 'icon size', 'icon sizes'),
    part(marks.size, 'arch size', 'arch sizes'),
  ].join(' · ');
  out.dataset['kinds'] = [...deep].sort().join(', ');
  out.title = `Parts with depth: ${out.dataset['kinds']}`;
  out.dataset['ready'] = '';
}

// ---------- start: the address names a language and a scheme, else what this browser chose last ----------

const params = new URLSearchParams(location.search);
const asked = (value: string | null, allowed: readonly string[]) => (value && allowed.includes(value) ? value : null);
const scheme = (asked(params.get('scheme'), ['device', 'light', 'dark']) ?? asked(read('language-scheme'), ['light', 'dark']) ?? 'device') as Scheme;
const lang = (asked(params.get('lang'), LANGS) ?? asked(read('language-lang'), LANGS) ?? 'now') as Lang;
applyScheme(scheme);
document.fonts.ready.then(() => applyLang(lang));
applyLang(lang);

document.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (input.name === 'scheme') {
    applyScheme(input.value as Scheme);
    write('language-scheme', input.value === 'device' ? null : input.value);
  }
  if (input.name === 'lang') {
    applyLang(input.value as Lang);
    write('language-lang', input.value);
  }
});

// A tool is on or off; the screens' links and forms go nowhere: they are drawings to press.
document.addEventListener('click', (event) => {
  const target = event.target as Element;
  const toolButton = target.closest('.screen .mp-tool');
  if (toolButton) toolButton.setAttribute('aria-pressed', String(toolButton.getAttribute('aria-pressed') !== 'true'));
  if (target.closest('.screen a')) event.preventDefault();
});
document.addEventListener('submit', (event) => event.preventDefault());
