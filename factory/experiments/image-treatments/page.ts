/**
 * Writes the comparison page: one self-contained HTML file, images inline, no requests.
 * Indexed images are stored once as grayscale PNG and recoloured in the browser by rewriting
 * them as palette PNGs (same pixel data), so a palette switch costs no page bytes.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Row, Stored } from './build.ts';
import { TREATMENTS, WIDTHS } from './catalog.ts';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

export const LOOKS = [
  { id: 'paper', label: 'Paper', ground: '#F4F0E6', ink: '#1C1B18', accent: '#B53F39', weak: '#E3B58A', scheme: 'light' },
  { id: 'night', label: 'Night', ground: '#121615', ink: '#ECEFE9', accent: '#E0A458', weak: '#5A4632', scheme: 'dark' },
  { id: 'newsprint', label: 'Newsprint', ground: '#FCFCF7', ink: '#202020', accent: '#1F4E9C', weak: '#F2C14E', scheme: 'light' },
];

export function writePage(path: string, samples: { id: string; label: string; artist: string; license: string }[], rows: Row[], stored: Record<string, Stored>) {
  const items: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(stored)) {
    if (s.kind === 'indexed') items[k] = { k: 'i', l: s.levels, w: s.w, h: s.h, s: s.scale, c: s.colours, d: b64(s.png) };
    else if (s.kind === 'colour') items[k] = { k: 'c', w: s.w, h: s.h, t: s.mediaType, d: b64(s.bytes) };
    else if (s.kind === 'duotone') items[k] = { k: 'd', w: s.w, h: s.h, d: b64(s.bytes) };
    else if (s.kind === 'tonemap') items[k] = { k: 't', gw: s.gw, gh: s.gh, n: s.lines, d: b64(s.tone) };
    else items[k] = { k: 'n', r: s.reason };
  }
  const data = {
    widths: WIDTHS,
    looks: LOOKS,
    samples: samples.map(({ id, label, artist, license }) => ({ id, label, credit: `${artist}, ${license.toLowerCase()}` })),
    treatments: TREATMENTS,
    rows: rows.map((r) => ({ s: r.sample, w: r.width, t: r.treatment, f: r.file, fh: r.fileHow, p: r.pack, ph: r.packHow, st: r.stored })),
    items,
  };
  const screen = readFileSync(join(import.meta.dir, 'screen.js'), 'utf8').replace(/^export /m, '');
  const body = `<title>Image treatments</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
:root { --bg: #f5f3f0; --fg: #2a2520; --muted: #5c564e; --line: #d6d0c6; --raised: #fff; --ground: #F4F0E6; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #1a1815; --fg: #f5f3f0; --muted: #b8b1a7; --line: #3a362f; --raised: #24211d; color-scheme: dark; } }
:root[data-theme="dark"] { --bg: #1a1815; --fg: #f5f3f0; --muted: #b8b1a7; --line: #3a362f; --raised: #24211d; color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.4 system-ui, -apple-system, sans-serif; }
header { background: var(--bg); border-bottom: 1px solid var(--line); padding-block: 8px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; }
@media (min-width: 700px) { header { position: sticky; top: env(safe-area-inset-top, 0px); z-index: 2; } body::before { content: ""; position: fixed; inset: 0 0 auto; height: env(safe-area-inset-top, 0px); z-index: 10; background: var(--bg); } }
h1 { font-size: 15px; margin: 0; font-weight: 600; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.seg button { font: inherit; font-size: 13px; color: var(--fg); background: transparent; border: 0; padding: 4px 9px; min-height: 32px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
main { padding-block: 12px 48px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
section { margin: 0 0 24px; }
h2 { font-size: 15px; margin: 16px 0 4px; font-weight: 600; }
.credit { color: var(--muted); font-size: 12px; margin: 0 0 8px; }
.grid { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
figure { margin: 0; max-width: 100%; width: fit-content; }
.frame { background: var(--ground); padding: 8px; border-radius: 4px; max-width: 100%; overflow: hidden; width: fit-content; }
.frame { overflow-x: auto; }
.frame img, .frame canvas { display: block; max-width: none; height: auto; image-rendering: pixelated; }
.fit .frame img, .fit .frame canvas { max-width: 100%; }
.fit .frame img, .fit .frame canvas { width: 100% !important; }
.fit figure, .fit .frame { width: min(100%, 420px); }
figcaption { font-size: 12px; margin-top: 4px; max-width: 100%; }
figcaption b { font-weight: 600; }
figcaption span { color: var(--muted); display: block; font-variant-numeric: tabular-nums; }
.refused { padding: 24px 8px; color: var(--muted); font-size: 12px; max-width: 240px; }
.note { color: var(--muted); font-size: 12px; }
</style>
<header>
  <h1>Image treatments</h1>
  <div class="seg" id="width" role="group" aria-label="Width"></div>
  <div class="seg" id="look" role="group" aria-label="Palette"></div>
  <div class="seg" id="accent" role="group" aria-label="Accent"><button data-v="strong">Strong accent</button><button data-v="weak">Weak accent</button></div>
  <div class="seg" id="size" role="group" aria-label="Pixels"><button data-v="device">Actual pixels</button><button data-v="fit">Fit</button></div>
  <div class="seg" id="theme" role="group" aria-label="Page theme"><button data-v="light">Light</button><button data-v="dark">Dark</button></div>
  <span class="note" id="contrast"></span>
</header>
<main id="main"></main>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script>
${screen}
const DATA = JSON.parse(document.getElementById('data').textContent);
const state = { width: 720, look: matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'paper', accent: 'strong', size: 'device' };
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const out = new Uint8Array(12 + data.length); const v = new DataView(out.buffer); v.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i); out.set(data, 8); v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length))); return out; }
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => { const [r, g, b] = hex(h).map((c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a, b, t) => { const p = hex(a), q = hex(b); return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
function look() { const l = DATA.looks.find((x) => x.id === state.look); return { ...l, accent: state.accent === 'weak' ? l.weak : l.accent }; }
/** Colours by index, darkest first. */
function colours(kind, levels) {
  const l = look();
  const pair = (a, b) => [a, b].sort((p, q) => lum(p) - lum(q));
  if (kind === 'ink') return pair(l.ink, l.ground);
  if (kind === 'accent') return pair(l.accent, l.ground);
  return [l.ink, l.accent, mix(l.accent, l.ground, 0.5), l.ground].sort((p, q) => lum(p) - lum(q));
}
/** The stored grayscale PNG, rewritten as a palette PNG with these colours. Same IDAT. */
const urls = new Map();
function recoloured(key, item) {
  const cs = colours(item.c, item.l);
  const id = key + cs.join();
  if (urls.has(id)) return urls.get(id);
  const src = bytes(item.d);
  const v = new DataView(src.buffer);
  const parts = [src.subarray(0, 8)];
  let o = 8;
  while (o < src.length) {
    const len = v.getUint32(o); const type = String.fromCharCode(...src.subarray(o + 4, o + 8));
    if (type === 'IHDR') { const d = src.slice(o + 8, o + 8 + len); d[9] = 3; parts.push(chunk('IHDR', d)); const plte = new Uint8Array(cs.length * 3); cs.forEach((c, i) => plte.set(hex(c), i * 3)); parts.push(chunk('PLTE', plte)); }
    else parts.push(src.subarray(o, o + 12 + len));
    o += 12 + len;
  }
  const url = URL.createObjectURL(new Blob(parts, { type: 'image/png' }));
  urls.set(id, url);
  return url;
}
const coverage = new Map();
function paint(canvas, key, item) {
  const l = look();
  if (item.k === 't') {
    let cov = coverage.get(key);
    const w = state.width, h = Math.round((item.gh / item.gw) * w);
    if (!cov) { cov = screenToneMap(bytes(item.d), item.gw, item.gh, w, h, item.n, 3); coverage.set(key, cov); }
    const [dark, light] = [l.accent, l.ground].sort((p, q) => lum(p) - lum(q)).map(hex);
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); const img = ctx.createImageData(w, h);
    for (let i = 0; i < cov.length; i++) { const a = cov[i]; for (let c = 0; c < 3; c++) img.data[i * 4 + c] = light[c] + (dark[c] - light[c]) * a; img.data[i * 4 + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  } else {
    const im = new Image();
    im.onload = () => {
      canvas.width = item.w; canvas.height = item.h;
      const ctx = canvas.getContext('2d'); ctx.drawImage(im, 0, 0);
      const d = ctx.getImageData(0, 0, item.w, item.h);
      const [a, g] = [l.accent, l.ground].sort((p, q) => lum(p) - lum(q)).map(hex); // dark to light, so night is not a negative
      for (let i = 0; i < d.data.length; i += 4) { const t = d.data[i] / 255; for (let c = 0; c < 3; c++) d.data[i + c] = a[c] + (g[c] - a[c]) * t; }
      ctx.putImageData(d, 0, 0);
    };
    im.src = 'data:image/webp;base64,' + item.d;
  }
}
const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '–');
let observer;
function render() {
  const l = look();
  document.documentElement.style.setProperty('--ground', l.ground);
  document.getElementById('main').className = state.size === 'fit' ? 'fit' : '';
  document.getElementById('contrast').textContent = 'Accent on ground ' + ratio(l.accent, l.ground).toFixed(1) + ':1';
  for (const id of ['width', 'look', 'accent', 'size']) for (const b of document.querySelectorAll('#' + id + ' button')) b.setAttribute('aria-pressed', String(b.dataset.v === String(state[id])));
  observer?.disconnect();
  observer = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { observer.unobserve(e.target); paint(e.target, e.target.dataset.key, DATA.items[e.target.dataset.key]); } }, { rootMargin: '400px' });
  const dpr = devicePixelRatio || 1;
  const main = document.getElementById('main');
  main.replaceChildren();
  for (const s of DATA.samples) {
    const sec = document.createElement('section');
    sec.innerHTML = '<h2></h2><p class="credit"></p><div class="grid"></div>';
    sec.querySelector('h2').textContent = s.label;
    sec.querySelector('.credit').textContent = s.credit;
    const grid = sec.querySelector('.grid');
    for (const t of DATA.treatments) {
      const key = s.id + '/' + state.width + '/' + t.id;
      const item = DATA.items[key];
      const row = DATA.rows.find((r) => r.s === s.id && r.w === state.width && r.t === t.id);
      if (!item || !row) continue;
      const fig = document.createElement('figure');
      const frame = document.createElement('div'); frame.className = 'frame'; fig.append(frame);
      const shownW = item.k === 't' ? state.width : item.k === 'i' ? item.w * item.s : item.w;
      if (item.k === 'n') { const r = document.createElement('div'); r.className = 'refused'; r.textContent = 'Refused: ' + item.r; frame.append(r); }
      else if (item.k === 'i' || item.k === 'c') {
        const img = document.createElement('img'); img.loading = 'lazy'; img.alt = s.label + ', ' + t.label;
        img.src = item.k === 'i' ? recoloured(key, item) : 'data:' + item.t + ';base64,' + item.d;
        img.style.width = (state.size === 'fit' ? '' : (item.k === 'c' ? state.width : shownW) / dpr + 'px');
        if (item.k === 'c') img.style.imageRendering = 'auto';
        frame.append(img);
      } else {
        const c = document.createElement('canvas'); c.dataset.key = key; c.setAttribute('role', 'img'); c.setAttribute('aria-label', s.label + ', ' + t.label);
        const h = item.k === 't' ? Math.round((item.gh / item.gw) * state.width) : item.h;
        c.width = shownW; c.height = h; c.style.width = state.size === 'fit' ? '' : shownW / dpr + 'px';
        frame.append(c); observer.observe(c);
      }
      const cap = document.createElement('figcaption');
      cap.innerHTML = '<b></b><span></span><span></span>';
      cap.querySelector('b').textContent = t.label;
      const [a, b] = cap.querySelectorAll('span');
      a.textContent = Number.isFinite(row.f) ? 'File ' + fmt(row.f) + ' B, ' + row.fh : 'Refused';
      b.textContent = Number.isFinite(row.p) ? 'In link ' + fmt(row.p) + ' B (' + fmt(Math.ceil(row.p * 4 / 3)) + ' chars), ' + row.st : '';
      fig.append(cap);
      grid.append(fig);
    }
    main.append(sec);
  }
}
function seg(id, values, labels) {
  const el = document.getElementById(id);
  if (values) el.replaceChildren(...values.map((v, i) => { const b = document.createElement('button'); b.dataset.v = v; b.textContent = labels[i]; return b; }));
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; state[id] = id === 'width' ? Number(b.dataset.v) : b.dataset.v; if (id === 'width') coverage.clear(); render(); });
}
seg('width', DATA.widths, DATA.widths.map((w) => w + ' px'));
seg('look', DATA.looks.map((l) => l.id), DATA.looks.map((l) => l.label));
seg('accent'); seg('size');
document.getElementById('theme').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) document.documentElement.dataset.theme = b.dataset.v; });
render();
</script>
`;
  // page.html opens anywhere on its own; artifact.html is the same page without the document skeleton, for publishing.
  const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n${body}</html>\n`;
  writeFileSync(path, html);
  writeFileSync(join(import.meta.dir, 'out', 'artifact.html'), body);
  console.log(`page ${(html.length / 1e6).toFixed(2)} MB`);
}
