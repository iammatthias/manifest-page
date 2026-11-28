// The theme study's grid judgement (factory/experiments/themes/grid.ts, "Layout quality" in
// factory/research/themes.md), measured on the product's reader page. `declared()`, the measures and
// the constants are imported from the study unchanged, so the declared grid is one source. MEASURE
// and `judge` are the study's, changed for the product's DOM and content:
// - the sheet is article.mp-pub.mr-sheet; the mark is svg.mp-mark and its ink is the svg box less its
//   air (17.5% each side, 7.5% over, 9.5% under);
// - a picture is a paragraph holding only a canvas or img: the paragraph's box is spaced, the
//   picture's own box is sized. A dithered canvas is drawn at whole device pixels per stored pixel,
//   so it may be narrower than the column: it must not be wider, and stands on the column's left edge
//   (centred in folio and chapbook);
// - h1 to h6 are headings; ol indents as ul does; pre and table scroll inside themselves, so their box
//   is judged, not their text; hr is centred on its column with two lines of space either side;
// - broadsheet's runs (div.mp-pub-run) are looked through; a run marked data-long stays one 31 em
//   column in the two-column form;
// - the closing line includes its icon and its fingerprint button's box (its padding is part of the
//   centred group), sits three lines under the last block (two in card, as the
//   study's card does), and the reader's controls after it are reported, not judged, except that
//   they must not overlap the sheet's parts, cross card's border or sit over cover's block;
// - the description under the title, and the number's own word space in cover and margin.
import { CENTRED, EDGE, IMAGE_SHARE, declared, type Rect } from '../../factory/experiments/themes/grid.ts';

export type Block = { tag: string; box: Rect; ink: Rect[]; items: Rect[]; pic: Rect | null; dither: boolean; long: boolean };
export type Measured = {
  W: number; F: number; vh: number; fits: boolean; outside: string[]; scrolls: string[];
  layout: string; typeface: string; palette: string; theme: string; short: boolean; titleAttr: string | null; titleSize: number; headingSize: number;
  mark: Rect | null; name: Rect[]; no: Rect[]; noParts: Rect[][]; noSize: number; time: Rect[]; title: Rect[]; description: Rect[];
  head: Rect; page: Rect; body: Rect; blocks: Block[]; signoff: Rect | null; signName: Rect[]; closing: Rect[]; closingBox: Rect;
  controls: Rect[]; cpl: number | null; fraunces: boolean;
};

/** Evaluated in the reader page: where the ink of every part of the sheet is, relative to the sheet. */
export const MEASURE = `(() => {
  const pub = document.querySelector('article.mp-pub.mr-sheet');
  const o = pub.getBoundingClientRect();
  const rel = (r) => ({ l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top });
  const box = (el) => (el ? rel(el.getBoundingClientRect()) : null);
  const q = (s) => pub.querySelector(s);
  const page = q('.mp-pub-page');
  const ink = (el, icons = false) => {
    if (!el) return [];
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.data.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) out.push(rel(r));
    }
    if (icons) for (const svg of el.querySelectorAll('svg, button')) { const r = svg.getBoundingClientRect(); if (r.width > 0.5) out.push(rel(r)); }
    return out;
  };
  const markInk = (svg) => { if (!svg) return null; const b = box(svg); const w = b.r - b.l, h = b.b - b.t; return { l: b.l + 0.175 * w, r: b.r - 0.175 * w, t: b.t + 0.075 * h, b: b.b - 0.095 * h }; };
  const isPicture = (el) => el.tagName === 'P' && el.children.length === 1 && el.querySelector(':scope > :is(canvas, img, .mp-external, .mp-missing-image)') && !el.textContent.trim();
  const body = q('.mp-pub-body');
  const blockEls = body ? [...body.children].flatMap((el) => (el.classList.contains('mp-pub-run') ? [...el.children] : [el])) : [];
  const cpl = (() => {
    const ps = blockEls.filter((p) => p.tagName === 'P' && !isPicture(p));
    if (!ps.length) return null;
    const p = ps.reduce((a, b) => (b.textContent.length > a.textContent.length ? b : a));
    const node = [...p.childNodes].reduce((a, b) => (b.textContent.length > a.textContent.length ? b : a));
    const text = node.nodeType === 3 ? node : node.firstChild;
    const range = document.createRange();
    const lines = [];
    let top = null;
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i); range.setEnd(text, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      if (top === null || Math.abs(r.top - top) > 4) { lines.push(0); top = r.top; }
      lines[lines.length - 1]++;
    }
    const full = lines.slice(1, -1).sort((a, b) => a - b);
    return full.length >= 3 ? full[Math.floor(full.length / 2)] : null;
  })();
  const closing = q('footer.mp-pub-closing');
  const after = [];
  for (let el = closing?.nextElementSibling; el; el = el.nextElementSibling) after.push(el);
  const inControls = (e) => after.some((c) => c.contains(e));
  const outside = [...page.querySelectorAll('*')].filter((e) => {
    if (inControls(e) || e.closest('pre, table') !== null && !e.matches('pre, table')) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > o.right + 0.5 || r.left < o.left - 0.5);
  }).map((e) => (typeof e.className === 'string' && e.className) || e.tagName);
  // A pre scrolls sideways inside its own box by design (overflow-x: auto); the page itself must not, which fits asserts.
  const scrolls = [...pub.querySelectorAll('.mp-pub-body table')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName);
  const number = q('.mp-pub-number');
  const noSpans = number ? [...number.querySelectorAll(':scope > span')] : [];
  return {
    W: pub.clientWidth, F: parseFloat(getComputedStyle(pub).fontSize), vh: innerHeight, fits: document.documentElement.scrollWidth <= innerWidth, outside, scrolls,
    layout: pub.dataset.layout, typeface: pub.dataset.typeface, palette: pub.dataset.palette, theme: pub.dataset.theme, short: pub.hasAttribute('data-short'), titleAttr: pub.getAttribute('data-title'),
    titleSize: parseFloat(getComputedStyle(q('.mp-pub-title')).fontSize),
    headingSize: Math.max(0, ...[...pub.querySelectorAll('.mp-pub-body :is(h1, h2, h3, h4, h5, h6)')].map((h) => parseFloat(getComputedStyle(h).fontSize))),
    mark: markInk(q('.mp-pub-masthead svg.mp-mark')), name: ink(q('.mp-pub-head .mp-pub-name')), no: ink(number), noParts: noSpans.map((s) => ink(s)), noSize: number ? parseFloat(getComputedStyle(number).fontSize) : 0,
    time: ink(q('.mp-pub-dateline > time')), title: ink(q('.mp-pub-title')), description: ink(q('.mp-pub-description')),
    head: box(q('.mp-pub-head')), page: box(page), body: box(body),
    blocks: blockEls.map((el) => {
      const picture = isPicture(el);
      const media = picture ? el.querySelector('canvas, img') : null;
      const tag = /^H[1-6]$/.test(el.tagName) ? 'H' : picture ? 'PIC' : el.tagName;
      return {
        tag, box: box(el), pic: media ? box(media) : null, dither: !!media?.classList.contains('mp-treated-dither'), long: !!el.closest('.mp-pub-run[data-long]'),
        ink: picture ? [] : tag === 'PRE' || tag === 'TABLE' || tag === 'HR' ? [box(el)] : ink(el),
        items: [...el.querySelectorAll(':scope > li')].map((li) => ink(li)[0]),
      };
    }),
    signoff: box(q('.mp-pub-signoff')), signName: ink(q('.mp-pub-signoff .mp-pub-name')), closing: ink(closing, true), closingBox: box(closing),
    // A pill that floats (position: fixed, on phones) is over the content by design; only one in flow is judged.
    controls: after.map((c) => c.querySelector('.mr-pill') ?? c).filter((e) => getComputedStyle(e).position !== 'fixed').map((e) => box(e)).filter((r) => r && r.r - r.l > 0),
    cpl,
    fraunces: [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Fraunces Variable' && f.status === 'loaded') && document.fonts.check("1em 'Fraunces Variable'"),
  };
})()`;

const near = (a: number, b: number, by = 1) => Math.abs(a - b) <= by;
const left = (rects: Rect[]) => Math.min(...rects.map((r) => r.l));
const right = (rects: Rect[]) => Math.max(...rects.map((r) => r.r));
/** Rects joined into lines: two rects share a line when they overlap by more than half the shorter one's height. */
function lines(rects: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const r of [...rects].sort((a, b) => a.t - b.t || a.l - b.l)) {
    const line = out.find((o) => Math.min(o.b, r.b) - Math.max(o.t, r.t) > 0.5 * Math.min(o.b - o.t, r.b - r.t));
    if (line) { line.l = Math.min(line.l, r.l); line.r = Math.max(line.r, r.r); line.t = Math.min(line.t, r.t); line.b = Math.max(line.b, r.b); } else out.push({ ...r });
  }
  return out;
}
const overlaps = (a: Rect, b: Rect) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2;

/** Every way the measured sheet departs from its layout's declared grid and from the rubric. Empty when it holds. */
export function judge(layout: string, m: Measured, short: boolean): string[] {
  const g = declared(layout, m.W, m.F, short);
  const fails: string[] = [];
  const fail = (what: string, got: number, want: number) => fails.push(`${what}: ${got.toFixed(1)}, declared ${want.toFixed(1)}`);
  const axis = m.W / 2;
  const centredHead = CENTRED.has(layout);
  const on = (what: string, rects: Rect[], side: 'l' | 'r', line: number, by = 1) => {
    if (!rects.length) return;
    for (const row of lines(rects)) if (!near(row[side], line, by)) { fail(`${what} ${side === 'l' ? 'left' : 'right'} edge`, row[side], line); return; }
  };
  const centred = (what: string, rects: Rect[], line = axis) => {
    for (const row of lines(rects)) if (!near((row.l + row.r) / 2, line, 1.5)) { fail(`${what} centre`, (row.l + row.r) / 2, line); return; }
  };
  const T = g.page;

  if (!m.fits) fails.push('the page scrolls sideways');
  if (m.outside.length) fails.push(`outside the sheet: ${m.outside.slice(0, 3).join(', ')}`);
  if (m.layout !== layout) fails.push(`the sheet is drawn in ${m.layout}, published in ${layout}`);
  if (m.short !== short) fails.push(`data-short is ${m.short}, the entry is ${short ? '' : 'not '}short`);

  // Masthead: the mark, then the name.
  if (m.mark) {
    if (centredHead || layout === 'broadsheet') centred('mark', [m.mark]);
    else if (!near(m.mark.l, T.left)) fail('mark left edge', m.mark.l, T.left);
  }
  if (centredHead || layout === 'broadsheet') centred('name', m.name);
  else if (!m.mark) on('name', m.name, 'l', T.left);
  if (layout === 'letter') on('signed name', m.signName, 'l', T.left);

  // Number and date.
  if (centredHead) centred('dateline', [...m.no, ...m.time]);
  else if (layout === 'broadsheet') { on('number', m.no, 'l', T.left); on('date', m.time, 'r', T.right); }
  else if (g.form === 'margin') { on('number', m.no, 'r', g.marginLine!); on('date', m.time, 'r', g.marginLine!); }
  else if (layout === 'letter' || (layout === 'card' && m.W >= 26 * m.F)) on('date', m.time, 'r', T.right);
  else if (layout === 'cover') { on('number', m.no, 'l', T.left); on('date', m.time, 'l', T.left); }
  else on('number', m.no, 'l', T.left);
  if (layout === 'card' && m.W >= 26 * m.F) on('number', m.no, 'r', T.right);
  // A number set large takes its word space from the layout (0.22 em), not from the face.
  if ((layout === 'cover' || layout === 'margin') && m.noParts.length === 2 && m.noParts.every((p) => p.length)) {
    const space = left(m.noParts[1]!) - right(m.noParts[0]!);
    if (!near(space, 0.22 * m.noSize, 1.5)) fail('the number’s word space', space, 0.22 * m.noSize);
  }

  // Title and description.
  if (centredHead) { centred('title', m.title); centred('description', m.description); } else { on('title', m.title, 'l', T.left); on('description', m.description, 'l', T.left); }
  if (m.title.length && right(m.title) > T.right + 1) fail('title right edge', right(m.title), T.right);
  // Hierarchy: the title is the largest text on the page, larger than any heading in the body.
  if (m.headingSize && m.titleSize <= m.headingSize) fail('title size against the body’s largest heading', m.titleSize, m.headingSize);

  // Body blocks.
  const cap = IMAGE_SHARE * m.vh;
  const columnsOf = (b: { long: boolean }) => (g.form === 'two' && b.long ? [{ left: T.left, right: T.left + 31 * m.F }] : g.columns);
  const column = (r: Rect, cols = g.columns) => cols.find((c) => r.l >= c.left - 1 && r.l <= c.right) ?? cols[0]!;
  const picture = (what: string, r: Rect, dither: boolean, cols: typeof g.columns) => {
    const height = r.b - r.t;
    const width = r.r - r.l;
    if (height > cap + 0.5) fail(`${what} height`, height, cap);
    const capped = near(height, cap, 1);
    const c = column(r, cols);
    const full = c.right - c.left;
    if (width > full + 1) fail(`${what} width`, width, full);
    const narrower = dither || capped;
    if (!narrower && !near(width, full)) fail(`${what} width`, width, full);
    if (centredHead) { if (!near((r.l + r.r) / 2, (c.left + c.right) / 2)) fail(`${what} centre`, (r.l + r.r) / 2, (c.left + c.right) / 2); }
    else if (!near(r.l, c.left)) fail(`${what}${dither ? ' (dithered)' : ''} left edge`, r.l, c.left);
  };
  m.blocks.forEach((b, i) => {
    const what = `${b.tag.toLowerCase()} ${i + 1}`;
    const cols = columnsOf(b);
    if (b.tag === 'PIC') return b.pic ? picture(what, b.pic, b.dither, cols) : undefined;
    if (!b.ink.length) return;
    if (b.tag === 'H') {
      if (g.form === 'margin') return on(what, b.ink, 'r', g.marginLine!);
      if (layout === 'chapbook') return centred(what, b.ink);
      return on(what, b.ink, 'l', T.left);
    }
    if (b.tag === 'HR') { const c = column(b.box, cols); return centred(what, [b.box], (c.left + c.right) / 2); }
    // A paragraph may be split over two columns: judge each column's share on its own.
    for (const c of cols) {
      const mine = b.ink.filter((r) => r.l >= c.left - 1 && r.l <= c.right + 1);
      if (!mine.length) continue;
      const list = b.tag === 'UL' || b.tag === 'OL';
      const indent = list ? 1.25 * m.F : b.tag === 'BLOCKQUOTE' ? m.F : 0;
      if (list) { for (const item of b.items) if (item && column(item, cols) === c && !near(item.l, c.left + indent)) { fail(`${what} text left edge`, item.l, c.left + indent); break; } }
      else if (!near(left(mine), c.left + indent)) fail(`${what} left edge`, left(mine), c.left + indent);
      if (right(mine) > c.right + 1) fail(`${what} right edge`, right(mine), c.right);
    }
    if (!cols.some((c) => b.ink.some((r) => r.l >= c.left - 1 && r.l <= c.right + 1))) fail(`${what} is in no column, left edge`, left(b.ink), T.left);
  });

  // Closing line: on the column, under a rule the column's width, three lines under the last block (two in card).
  if (centredHead) centred('closing line', m.closing); else on('closing line', m.closing, 'l', T.left);
  if (!near(m.closingBox.r, T.right)) fail('closing rule right edge', m.closingBox.r, T.right);
  if (!centredHead && !near(m.closingBox.l, T.left)) fail('closing rule left edge', m.closingBox.l, T.left);
  const above = m.signoff ?? m.body;
  if (above) { const want = (layout === 'card' ? 2 : 3) * m.F; if (!near(m.closingBox.t - above.b, want, 0.75)) fail('space above the closing line', m.closingBox.t - above.b, want); }

  // Nothing but a declared bleed is near the sheet's edge.
  const texts = [m.name, m.no, m.time, m.title, m.description, m.signName, m.closing, ...m.blocks.map((b) => b.ink)].flat();
  if (texts.length && left(texts) < EDGE - 0.5) fail('text nearest the left edge', left(texts), EDGE);
  if (texts.length && right(texts) > m.W - EDGE + 0.5) fail('text nearest the right edge', m.W - right(texts), EDGE);
  if (layout === 'card' && (m.page.l < EDGE - 0.5 || m.page.r > m.W - EDGE + 0.5)) fail('card border to the edge', Math.min(m.page.l, m.W - m.page.r), EDGE);
  if (layout === 'cover' && (!near(m.head.l, 0) || !near(m.head.r, m.W))) fail('cover block from edge to edge, the gap', Math.max(m.head.l, m.W - m.head.r), 0);

  // Rhythm: the body's first and last blocks carry no space of their own, and a heading has more space above than below.
  if (g.form !== 'two' && m.blocks.length) {
    if (!near(m.blocks[0]!.box.t, m.body.t, 0.5)) fail('space above the first block', m.blocks[0]!.box.t - m.body.t, 0);
    if (!near(m.blocks.at(-1)!.box.b, m.body.b, 0.5)) fail('space below the last block', m.body.b - m.blocks.at(-1)!.box.b, 0);
  }
  // The space between two blocks is the scale's step for that pair, once: a line, a line and a half beside a picture,
  // two lines above a heading and around a rule, and half a line below a heading. Chapbook sets paragraphs solid.
  if (g.form !== 'two') {
    const flow = g.form === 'margin' ? m.blocks.map((b, i) => ({ ...b, headed: m.blocks[i - 1]?.tag === 'H' })).filter((b) => b.tag !== 'H') : m.blocks.map((b) => ({ ...b, headed: false }));
    flow.forEach((b, i) => {
      if (i === 0) return;
      const prev = flow[i - 1]!;
      const step = b.tag === 'H' || b.headed || b.tag === 'HR' || prev.tag === 'HR' ? 2 : prev.tag === 'H' ? (layout === 'chapbook' ? 0.75 : 0.5) : b.tag === 'PIC' || prev.tag === 'PIC' ? 1.5 : layout === 'chapbook' && b.tag === 'P' && prev.tag === 'P' ? 0 : 1;
      if (!near(b.box.t - prev.box.b, step * m.F, 0.75)) fail(`space above ${b.tag.toLowerCase()} ${m.blocks.findIndex((x) => x.box === b.box) + 1} (after ${prev.tag.toLowerCase()})`, b.box.t - prev.box.b, step * m.F);
    });
  }
  if (g.form === 'one') m.blocks.forEach((b, i) => {
    if (b.tag !== 'H' || i === 0 || i === m.blocks.length - 1) return;
    const above = b.box.t - m.blocks[i - 1]!.box.b;
    const below = m.blocks[i + 1]!.box.t - b.box.b;
    if (!(above > below + 1)) fail(`heading ${i + 1} space above against below`, above, below);
  });

  // No two parts' ink overlaps (judged on the middle three fifths of each text box), and the reader's controls overlap none.
  const core = (rects: Rect[]) => rects.map((r) => ({ ...r, t: r.t + 0.2 * (r.b - r.t), b: r.b - 0.2 * (r.b - r.t) }));
  const parts: [string, Rect[]][] = [['name', core(m.name)], ['number', core(m.no)], ['date', core(m.time)], ['title', core(m.title)], ['description', core(m.description)], ...m.blocks.map((b, i): [string, Rect[]] => [`${b.tag.toLowerCase()} ${i + 1}`, b.tag === 'PIC' ? (b.pic ? [b.pic] : []) : b.tag === 'HR' ? [] : core(b.ink)]), ['signed name', core(m.signName)], ['closing', core(m.closing)]];
  if (m.mark) parts.push(['mark', [m.mark]]);
  outer: for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) for (const a of parts[i]![1]) for (const b of parts[j]![1]) {
    if (overlaps(a, b)) { fails.push(`${parts[i]![0]} overlaps ${parts[j]![0]}`); break outer; }
  }
  for (const c of m.controls) {
    const hit = parts.find(([, rects]) => rects.some((r) => overlaps(r, c)));
    if (hit) fails.push(`the reader's controls overlap ${hit[0]}`);
    if (layout === 'card' && (c.l < m.page.l - 0.5 || c.r > m.page.r + 0.5 || c.b > m.page.b + 0.5)) fails.push('the reader’s controls cross the card’s border');
    if (layout === 'cover' && overlaps(c, m.head)) fails.push('the reader’s controls sit over the cover block');
  }

  // Measure: 45 to 75 characters a line wherever the sheet has room for the whole column.
  if (g.full && m.cpl !== null && (m.cpl < 45 || m.cpl > 75)) fail('characters per line', m.cpl, 60);
  return fails;
}
