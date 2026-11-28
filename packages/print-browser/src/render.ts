/**
 * Plan to SVG (MP-PRT-016, MP-PRT-017). Preview, proof and printed output all come from these
 * functions, and they only translate: every glyph is the font's outline placed at the plan's
 * position, every image is the plan's retained crop in the plan's painted box, and every panel
 * is turned by the plan's rotation. Nothing is laid out again, so the browser never reflows
 * text. The coordinate unit is the micrometre; the root element carries the physical size in
 * millimetres, so print output is vector at the plan's exact dimensions.
 *
 * The functions return plain node descriptions, so they can be checked against the plan in
 * any runtime; `toDom` turns one into elements. Edition text never becomes markup: it reaches
 * the DOM only as the text of a node.
 */
import type { DrawCommand, GlyphRun, LogicalPage, RasterBox, Rule, SheetSide } from '@manifest/print';
import type { Outlines } from './job';

export type SvgNode = { tag: string; attrs: Record<string, string>; children: SvgNode[]; text?: string };

export type RenderContext = {
  outlines: Outlines;
  /** A same-document address for an asset's verified bytes (a blob: URL), or null when unavailable. */
  image(assetHash: string): string | null;
  /** Unique per document, so glyph definitions of several SVGs never collide. */
  idPrefix: string;
  /** Screen overlays: each page's safe area, and the sheet's printable boundary at this inset. */
  overlays?: { sheetInsetUm: number } | null;
};

const node = (tag: string, attrs: Record<string, string | number> = {}, children: SvgNode[] = [], text?: string): SvgNode => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) out[k] = String(v);
  return text === undefined ? { tag, attrs: out, children } : { tag, attrs: out, children, text };
};

/** Micrometres per font unit at a size, to nine significant digits. */
export function glyphScale(sizeMilliPt: number, unitsPerEm: number): string {
  return String(Number(((sizeMilliPt * 25_400) / (unitsPerEm * 72_000)).toPrecision(9)));
}

export const mm = (um: number) => `${um / 1000}mm`;

const FOLD_DASH = '3000 2000';

function rule(r: Rule): SvgNode {
  return node('line', {
    x1: r.from.xUm,
    y1: r.from.yUm,
    x2: r.to.xUm,
    y2: r.to.yUm,
    stroke: r.color,
    'stroke-width': r.widthUm,
    ...(r.purpose === 'fold' ? { 'stroke-dasharray': FOLD_DASH } : {}),
    'data-purpose': r.purpose,
  });
}

/** Defines each glyph a page uses once, as a path in font units. */
class Glyphs {
  private readonly defined = new Map<string, string>();
  readonly defs: SvgNode[] = [];
  constructor(private readonly ctx: RenderContext) {}

  id(digest: string, glyphId: number): string | null {
    const key = `${digest}:${glyphId}`;
    const known = this.defined.get(key);
    if (known) return known;
    const d = this.ctx.outlines[digest]?.glyphs[glyphId];
    if (d === undefined) return null;
    const id = `${this.ctx.idPrefix}-g${this.defined.size}`;
    this.defined.set(key, id);
    this.defs.push(node('path', { id, d }));
    return id;
  }
}

function glyphRun(run: GlyphRun, glyphs: Glyphs, ctx: RenderContext): SvgNode {
  const upem = ctx.outlines[run.fontDigest]?.unitsPerEm ?? 1000;
  const k = glyphScale(run.fontSizeMilliPt, upem);
  const uses = run.glyphs.flatMap((g) => {
    const id = glyphs.id(run.fontDigest, g.glyphId);
    return id ? [node('use', { href: `#${id}`, transform: `translate(${g.xUm} ${g.yUm}) scale(${k} -${k})` })] : [];
  });
  return node('g', { fill: run.color, 'data-purpose': run.purpose }, uses);
}

function raster(r: RasterBox, ctx: RenderContext): SvgNode {
  const href = ctx.image(r.assetHash);
  const { box, sourceCrop: c } = r;
  if (!href) return node('rect', { x: box.xUm, y: box.yUm, width: box.widthUm, height: box.heightUm, fill: '#DDDDDD', 'data-missing-image': r.occurrenceId });
  // The retained crop, in millionths of the source, becomes the viewBox of a nested SVG whose
  // image spans 0..1,000,000 on both axes: the browser paints exactly that rectangle into the box.
  const image = node('image', { href, x: 0, y: 0, width: 1_000_000, height: 1_000_000, preserveAspectRatio: 'none' });
  const inner = node('svg', { x: box.xUm, y: box.yUm, width: box.widthUm, height: box.heightUm, viewBox: `${c.xMillionths} ${c.yMillionths} ${c.widthMillionths} ${c.heightMillionths}`, preserveAspectRatio: 'none', 'data-occurrence': r.occurrenceId }, [image]);
  if (r.rotation === 0) return inner;
  const cx = box.xUm + box.widthUm / 2;
  const cy = box.yUm + box.heightUm / 2;
  return node('g', { transform: `rotate(${r.rotation} ${cx} ${cy})` }, [inner]);
}

function commands(page: LogicalPage, glyphs: Glyphs, ctx: RenderContext): SvgNode[] {
  return page.commands.map((c: DrawCommand) => (c.kind === 'glyphRun' ? glyphRun(c, glyphs, ctx) : c.kind === 'raster' ? raster(c, ctx) : rule(c)));
}

function safeArea(page: LogicalPage): SvgNode {
  const b = page.contentBox;
  return node('rect', { x: b.xUm, y: b.yUm, width: b.widthUm, height: b.heightUm, fill: 'none', stroke: '#2F6FB5', 'stroke-width': 250, 'stroke-dasharray': '1000 1000', class: 'print-overlay', 'data-purpose': 'safe-area' });
}

const root = (widthUm: number, heightUm: number, children: SvgNode[], label: string) =>
  node('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${widthUm} ${heightUm}`, width: mm(widthUm), height: mm(heightUm), role: 'img', 'aria-label': label }, children);

/** One logical page at its own size, upright. */
export function renderPage(page: LogicalPage, ctx: RenderContext, label: string): SvgNode {
  const glyphs = new Glyphs(ctx);
  const body = commands(page, glyphs, ctx);
  const paper = node('rect', { x: 0, y: 0, width: page.widthUm, height: page.heightUm, fill: '#FFFFFF' });
  return root(page.widthUm, page.heightUm, [node('defs', {}, glyphs.defs), paper, ...body, ...(ctx.overlays ? [safeArea(page)] : [])], label);
}

/** The transform that places an upright logical page into its panel. */
export function panelTransform(p: SheetSide['panels'][number]): string {
  const { xUm: x, yUm: y, widthUm: w, heightUm: h } = p.box;
  switch (p.rotation) {
    case 0:
      return `translate(${x} ${y})`;
    case 180:
      return `translate(${x + w} ${y + h}) rotate(180)`;
    case 90:
      return `translate(${x + w} ${y}) rotate(90)`;
    case 270:
      return `translate(${x} ${y + h}) rotate(270)`;
  }
}

/** One physical sheet side: its panels with their pages turned into place, then the guides on top. */
export function renderSheet(side: SheetSide, pages: ReadonlyMap<number, LogicalPage>, ctx: RenderContext, label: string): SvgNode {
  const glyphs = new Glyphs(ctx);
  const panels = side.panels.map((p) => {
    const page = pages.get(p.pageNumber);
    const content = page ? [...commands(page, glyphs, ctx), ...(ctx.overlays ? [safeArea(page)] : [])] : [];
    return node('g', { transform: panelTransform(p), 'data-page': p.pageNumber, 'data-rotation': p.rotation }, content);
  });
  const inset = ctx.overlays?.sheetInsetUm;
  const printable =
    inset === undefined
      ? []
      : [node('rect', { x: inset, y: inset, width: side.widthUm - 2 * inset, height: side.heightUm - 2 * inset, fill: 'none', stroke: '#B5452F', 'stroke-width': 250, 'stroke-dasharray': '500 1500', class: 'print-overlay', 'data-purpose': 'printable' })];
  const paper = node('rect', { x: 0, y: 0, width: side.widthUm, height: side.heightUm, fill: '#FFFFFF' });
  return root(side.widthUm, side.heightUm, [node('defs', {}, glyphs.defs), paper, ...panels, ...side.guides.map(rule), ...printable], label);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Elements for a node description. Attribute values and text are set as data, never parsed as markup. */
export function toDom(n: SvgNode, doc: Document = document): SVGElement {
  const el = doc.createElementNS(SVG_NS, n.tag) as SVGElement;
  for (const [k, v] of Object.entries(n.attrs)) if (k !== 'xmlns') el.setAttribute(k, v);
  if (n.text !== undefined) el.textContent = n.text;
  for (const child of n.children) el.appendChild(toDom(child, doc));
  return el;
}
