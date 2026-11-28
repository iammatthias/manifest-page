/**
 * The declared grid of each layout, worked out from the sheet's width and body size alone, and the
 * judgement of a measured sheet against it. shots.ts (Chromium) and webkit.ts (WebKit) share this.
 * The numbers here repeat the "Layout quality" table in factory/research/themes.md; they are not read
 * from the page, so a sheet that drifts off its grid fails.
 */
export type Span = { left: number; right: number };
export type Rect = { l: number; r: number; t: number; b: number };
export type Block = { tag: string; box: Rect; ink: Rect[]; items: Rect[] };
export type Measured = {
  W: number; F: number; vh: number; fits: boolean; outside: string[];
  mark: Rect | null; name: Rect[]; no: Rect[]; noSize: number; time: Rect[]; title: Rect[]; lead: Rect | null;
  head: Rect; page: Rect; body: Rect; blocks: Block[]; signName: Rect[]; closing: Rect[]; closingBox: Rect; cpl: number | null;
};
export type Grid = {
  form: 'one' | 'two' | 'margin';
  /** The sheet's side margin. */
  gutter: number;
  /** The outer frame the head sits in: the text column, the two columns together, or the card's inside. */
  page: Span;
  /** The column a paragraph starts in (two of them in the two-column form). */
  columns: Span[];
  /** Margin layout, wide form: the line the margin column's text ends on. */
  marginLine?: number;
  /** The column's width in em when the sheet has room for all of it. */
  measure: number;
  /** True when the sheet is wide enough for the column to reach its measure. */
  full: boolean;
};

export const LAYOUT_MEASURE: Record<string, number> = { column: 30, folio: 32, broadsheet: 31, margin: 31, cover: 31, letter: 31, card: 30, chapbook: 30, plate: 31 };
export const CENTRED = new Set(['folio', 'chapbook']);
/** A picture is never taller than this share of the window. */
export const IMAGE_SHARE = 0.7;
/** Nothing but a declared bleed comes closer to the sheet's edge than this. */
export const EDGE = 16;

export function declared(layout: string, W: number, F: number, short: boolean): Grid {
  const gutter = Math.min(48, Math.max(16, 0.08 * W - 16));
  const centred = (width: number): Span => { const left = Math.max(gutter, (W - width) / 2); return { left, right: W - left }; };
  const measure = LAYOUT_MEASURE[layout]!;
  const full = W - 2 * gutter >= measure * F;
  if (layout === 'broadsheet' && W >= 64 * F && !short) {
    const page = centred(60 * F);
    const width = (page.right - page.left - 2 * F) / 2;
    return { form: 'two', gutter, page, columns: [{ left: page.left, right: page.left + width }, { left: page.right - width, right: page.right }], measure: 29, full: true };
  }
  if (layout === 'margin' && W >= 48 * F) {
    const page = centred(42 * F);
    const text = { left: page.left + 11 * F, right: page.right };
    return { form: 'margin', gutter, page: text, columns: [text], marginLine: page.left + 9 * F, measure: 31, full: true };
  }
  if (layout === 'card') {
    const pad = W >= 36 * F ? 2 * F : F;
    const outer = centred(measure * F + 2 * pad + 4);
    const inner = { left: outer.left + 2 + pad, right: outer.right - 2 - pad };
    return { form: 'one', gutter, page: inner, columns: [inner], measure, full: W - 2 * gutter >= measure * F + 2 * pad + 4 };
  }
  const page = centred(measure * F);
  return { form: 'one', gutter, page, columns: [page], measure, full };
}

/** Evaluated in the page: where the ink of every part of the mixer's sheet is, relative to the sheet. */
export const MEASURE = `(() => {
  const pub = document.querySelector('#mix .pub');
  const o = pub.getBoundingClientRect();
  const rel = (r) => ({ l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top });
  const box = (el) => (el ? rel(el.getBoundingClientRect()) : null);
  const q = (s) => pub.querySelector(s);
  const ink = (el) => {
    if (!el) return [];
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.data.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) out.push(rel(r));
    }
    return out;
  };
  const cpl = (() => {
    const ps = [...pub.querySelectorAll('.pub-body > p, .pub-run > p')];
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
  const outside = [...pub.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > o.right + 0.5 || r.left < o.left - 0.5); }).map((e) => e.className || e.tagName);
  return {
    W: pub.clientWidth, F: parseFloat(getComputedStyle(pub).fontSize), vh: innerHeight, fits: pub.scrollWidth <= pub.clientWidth, outside,
    mark: box(q('.pub-masthead .pub-mark')), name: ink(q('.pub-masthead .pub-name')), no: ink(q('.pub-no')), noSize: parseFloat(getComputedStyle(q('.pub-no')).fontSize),
    time: ink(q('.pub-dateline time')), title: ink(q('.pub-title')), lead: box(q('.pub-head canvas')),
    head: box(q('.pub-head')), page: box(q('.pub-page')), body: box(q('.pub-body')),
    blocks: [...q('.pub-body').querySelectorAll(':scope > :not(.pub-run), :scope > .pub-run > *')].map((el) => ({ tag: el.classList.contains('pub-h') ? 'H' : el.tagName, box: box(el), ink: el.tagName === 'CANVAS' ? [] : ink(el), items: [...el.querySelectorAll('li')].map((li) => { const r = ink(li); return r[0]; }) })),
    signName: ink(q('.pub-signoff .pub-name')), closing: ink(q('.pub-closing')), closingBox: box(q('.pub-closing')), cpl,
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

  if (!m.fits) fails.push('the sheet scrolls sideways');
  if (m.outside.length) fails.push(`outside the sheet: ${m.outside.slice(0, 3).join(', ')}`);

  // Masthead: the mark, then the name.
  if (m.mark) {
    if (centredHead || layout === 'broadsheet') { centred('mark', [m.mark]); centred('name', m.name); }
    else if (!near(m.mark.l, T.left)) fail('mark left edge', m.mark.l, T.left);
  }
  if (layout === 'letter') on('signed name', m.signName, 'l', T.left);

  // Number and date.
  if (centredHead) centred('dateline', [...m.no, ...m.time]);
  else if (layout === 'broadsheet') { on('number', m.no, 'l', T.left); on('date', m.time, 'r', T.right); }
  else if (g.form === 'margin') { on('number', m.no, 'r', g.marginLine!); on('date', m.time, 'r', g.marginLine!); }
  else if (layout === 'letter' || (layout === 'card' && m.W >= 26 * m.F)) on('date', m.time, 'r', T.right);
  else if (layout === 'cover') { on('number', m.no, 'l', T.left); on('date', m.time, 'l', T.left); }
  else on('number', m.no, 'l', T.left);
  if (layout === 'card' && m.W >= 26 * m.F) on('number', m.no, 'r', T.right);

  // Title.
  if (centredHead) centred('title', m.title); else on('title', m.title, 'l', T.left);
  if (right(m.title) > T.right + 1) fail('title right edge', right(m.title), T.right);

  // Body blocks.
  const cap = IMAGE_SHARE * m.vh;
  const column = (r: Rect) => g.columns.find((c) => r.l >= c.left - 1 && r.l <= c.right) ?? g.columns[0]!;
  const picture = (what: string, r: Rect) => {
    const height = r.b - r.t;
    const width = r.r - r.l;
    if (height > cap + 0.5) fail(`${what} height`, height, cap);
    const capped = near(height, cap, 1);
    if (layout === 'plate') {
      if (!near((r.l + r.r) / 2, axis)) fail(`${what} centre`, (r.l + r.r) / 2, axis);
      const want = m.W < 42 * m.F ? m.W : (g.measure + 8) * m.F;
      if (!near(width, want)) fail(`${what} width`, width, want);
      return;
    }
    const c = column(r);
    if (centredHead) { if (!near((r.l + r.r) / 2, (c.left + c.right) / 2)) fail(`${what} centre`, (r.l + r.r) / 2, (c.left + c.right) / 2); }
    else if (!near(r.l, c.left)) fail(`${what} left edge`, r.l, c.left);
    if (!capped && !near(width, c.right - c.left)) fail(`${what} width`, width, c.right - c.left);
  };
  if (m.lead) picture('opening picture', m.lead);
  m.blocks.forEach((b, i) => {
    const what = `${b.tag.toLowerCase()} ${i + 1}`;
    if (b.tag === 'CANVAS') return picture(what, b.box);
    if (!b.ink.length) return;
    if (b.tag === 'H') {
      if (g.form === 'margin') return on(what, b.ink, 'r', g.marginLine!);
      if (layout === 'chapbook') return centred(what, b.ink);
      return on(what, b.ink, 'l', T.left);
    }
    // A paragraph may be split over two columns: judge each column's share on its own.
    for (const c of g.columns) {
      const mine = b.ink.filter((r) => r.l >= c.left - 1 && r.l <= c.right + 1);
      if (!mine.length) continue;
      const indent = b.tag === 'UL' ? 1.25 * m.F : b.tag === 'BLOCKQUOTE' ? m.F : 0;
      if (b.tag === 'UL') { for (const item of b.items) if (item && column(item) === c && !near(item.l, c.left + indent)) { fail(`${what} text left edge`, item.l, c.left + indent); break; } }
      else if (!near(left(mine), c.left + indent)) fail(`${what} left edge`, left(mine), c.left + indent);
      if (right(mine) > c.right + 1) fail(`${what} right edge`, right(mine), c.right);
    }
    if (!g.columns.some((c) => b.ink.some((r) => r.l >= c.left - 1 && r.l <= c.right + 1))) fail(`${what} is in no column, left edge`, left(b.ink), T.left);
  });

  // Closing line.
  if (centredHead) centred('closing line', m.closing); else on('closing line', m.closing, 'l', T.left);
  if (!near(m.closingBox.r, T.right)) fail('closing rule right edge', m.closingBox.r, T.right);

  // Nothing but a declared bleed is near the sheet's edge.
  const texts = [m.name, m.no, m.time, m.title, m.signName, m.closing, ...m.blocks.map((b) => b.ink)].flat();
  if (texts.length && left(texts) < EDGE - 0.5) fail('text nearest the left edge', left(texts), EDGE);
  if (texts.length && right(texts) > m.W - EDGE + 0.5) fail('text nearest the right edge', m.W - right(texts), EDGE);
  if (layout === 'card' && (m.page.l < EDGE - 0.5 || m.page.r > m.W - EDGE + 0.5)) fail('card border to the edge', Math.min(m.page.l, m.W - m.page.r), EDGE);

  // Rhythm: the body's first and last blocks carry no space of their own, and a heading has more space above than below.
  if (g.form !== 'two' && m.blocks.length) {
    if (!near(m.blocks[0]!.box.t, m.body.t, 0.5)) fail('space above the first block', m.blocks[0]!.box.t - m.body.t, 0);
    if (!near(m.blocks.at(-1)!.box.b, m.body.b, 0.5)) fail('space below the last block', m.body.b - m.blocks.at(-1)!.box.b, 0);
  }
  // The space between two blocks is the scale's step for that pair, once: a line, a line and a half beside a picture,
  // two lines above a heading and half a line below it. Chapbook sets paragraphs solid and indents them.
  if (g.form !== 'two') {
    const flow = g.form === 'margin' ? m.blocks.map((b, i) => ({ ...b, headed: m.blocks[i - 1]?.tag === 'H' })).filter((b) => b.tag !== 'H') : m.blocks.map((b) => ({ ...b, headed: false }));
    flow.forEach((b, i) => {
      if (i === 0) return;
      const prev = flow[i - 1]!;
      const want = (b.tag === 'H' || b.headed ? 2 : prev.tag === 'H' ? (layout === 'chapbook' ? 0.75 : 0.5) : b.tag === 'CANVAS' || prev.tag === 'CANVAS' ? 1.5 : layout === 'chapbook' && b.tag === 'P' && prev.tag === 'P' ? 0 : 1) * m.F;
      if (!near(b.box.t - prev.box.b, want, 0.75)) fail(`space above ${b.tag.toLowerCase()} ${m.blocks.indexOf(m.blocks.find((x) => x.box === b.box)!) + 1}`, b.box.t - prev.box.b, want);
    });
  }
  if (g.form === 'one') m.blocks.forEach((b, i) => {
    if (b.tag !== 'H' || i === 0 || i === m.blocks.length - 1) return;
    const above = b.box.t - m.blocks[i - 1]!.box.b;
    const below = m.blocks[i + 1]!.box.t - b.box.b;
    if (!(above > below + 1)) fail(`heading ${i + 1} space above against below`, above, below);
  });

  // No two blocks' ink overlaps. A text rect is the font's whole ascent and descent, which is taller than the letters
  // and than a tight line, so the middle three fifths of it stands for the ink.
  const core = (rects: Rect[]) => rects.map((r) => ({ ...r, t: r.t + 0.2 * (r.b - r.t), b: r.b - 0.2 * (r.b - r.t) }));
  const parts: [string, Rect[]][] = [['name', core(m.name)], ['number', core(m.no)], ['date', core(m.time)], ['title', core(m.title)], ...m.blocks.map((b, i): [string, Rect[]] => [`${b.tag.toLowerCase()} ${i + 1}`, b.tag === 'CANVAS' ? [b.box] : core(b.ink)]), ['signed name', core(m.signName)], ['closing', core(m.closing)]];
  if (m.mark) parts.push(['mark', [m.mark]]);
  if (m.lead) parts.push(['opening picture', [m.lead]]);
  outer: for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) for (const a of parts[i]![1]) for (const b of parts[j]![1]) {
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2) { fails.push(`${parts[i]![0]} overlaps ${parts[j]![0]}`); break outer; }
  }

  // Measure: 45 to 75 characters a line wherever the sheet has room for the whole column.
  if (g.full && m.cpl !== null && (m.cpl < 45 || m.cpl > 75)) fail('characters per line', m.cpl, 60);
  return fails;
}
