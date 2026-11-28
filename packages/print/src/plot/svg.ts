/**
 * Plot pages as SVG files for pen plotters (MP-PEX-008). Each file is one sheet side at its
 * physical size: width and height in millimetres, an integer viewBox in micrometres, so a
 * coordinate and a stroke width are both micrometres on paper. Each pen is a top-level
 * Inkscape layer (`inkscape:groupmode="layer"`) whose label starts with its place in the pen
 * order, the convention AxiDraw-style drivers read to plot one layer at a time (spec S35).
 * Geometry is absolute `M`/`L` paths only: no transforms, text, fonts, images, links, scripts,
 * filters, styles or animation. Text a person wrote reaches the file only as escaped
 * character data in `title`, `desc` and `metadata`.
 */
import { overLimit } from '../errors';
import type { Format, Paper, Point, SourceBinding } from '../types';
import { PLOT_POLICY } from './recipe';
import type { PlotComposition } from './compose';
import type { Pen, PlotMark, PlotterPage } from './types';

export type SvgMeta = { title: string; source: SourceBinding | null; paper: Paper; format: Format };
export type SvgOutput = { filename: string; text: string; pageNumber: number; penId: number | null };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/** A filename part: lower-case letters, digits and single hyphens, never empty. */
export function slug(text: string, fallback = 'edition'): string {
  const s = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s || fallback;
}

const mm = (um: number) => `${um / 1000}mm`;
const FORMAT_WORD: Record<Format, string> = { mini8: 'mini', booklet: 'booklet', reading: 'pages' };

export const penLayerLabel = (pen: Pen, position: number) => `${position} ${pen.label} ${pen.widthUm / 1000} mm`;

function pathData(m: PlotMark): string {
  const pts: Point[] = m.kind === 'stipple' ? [m.from, m.to] : m.points;
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.xUm} ${p.yUm}`).join('');
}

function svgFor(plot: PlotComposition, page: PlotterPage, meta: SvgMeta, pens: readonly { pen: Pen; position: number }[], totalPages: number): string {
  const { recipe } = plot;
  const order = recipe.penOrder.map((id, i) => {
    const pen = recipe.pens.find((p) => p.penId === id)!;
    return `${i + 1} ${pen.label} (${pen.color}, ${pen.widthUm / 1000} mm)`;
  });
  const desc = `Sheet ${page.pageNumber} of ${totalPages}. ${meta.paper}, ${page.widthUm / 1000} × ${page.heightUm / 1000} mm. Plot at 100% scale. Pens in order: ${order.join('; ')}. Paper ${recipe.paperColor}, no ink. A derived file: the publisher's signature does not cover it.`;
  const metadata = JSON.stringify({
    kind: 'manifest-plot',
    algorithmVersion: plot.algorithmVersion,
    plotDigest: plot.plotDigest,
    layoutDigest: plot.layoutDigest,
    recipeDigest: plot.recipeDigest,
    source: meta.source,
    page: page.pageNumber,
    pens: pens.map(({ pen, position }) => ({ position, ...pen })),
    paperColor: recipe.paperColor,
    signatureCoversFile: false,
  });
  const registration = new Set(plot.registrationMarkIds);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" version="1.1" width="${mm(page.widthUm)}" height="${mm(page.heightUm)}" viewBox="0 0 ${page.widthUm} ${page.heightUm}">`,
    `<title>${escape(meta.title)}</title>`,
    `<desc>${escape(desc)}</desc>`,
    `<metadata id="manifest-plot">${escape(metadata)}</metadata>`,
  ];
  for (const { pen, position } of pens) {
    lines.push(`<g id="pen-${position}" inkscape:groupmode="layer" inkscape:label="${escape(penLayerLabel(pen, position))}" fill="none" stroke="${pen.color}" stroke-width="${pen.widthUm}" stroke-linecap="round" stroke-linejoin="round">`);
    const mine = page.marks.filter((m) => m.penId === pen.penId);
    for (const m of mine) if (!registration.has(m.markId)) lines.push(`<path d="${pathData(m)}"/>`);
    const crosses = mine.filter((m) => registration.has(m.markId));
    if (crosses.length) lines.push(`<g id="pen-${position}-registration">`, ...crosses.map((m) => `<path d="${pathData(m)}"/>`), '</g>');
    lines.push('</g>');
  }
  lines.push('</svg>', '');
  return lines.join('\n');
}

/**
 * The files of a plot: one per sheet side with every pen as a layer (`combined`), or one per
 * sheet side and pen that draws there (`perColor`). Limits are checked before any is built.
 */
export function plotSvgFiles(plot: PlotComposition, meta: SvgMeta, mode: 'combined' | 'perColor'): SvgOutput[] {
  const ordered = plot.recipe.penOrder.map((id, i) => ({ pen: plot.recipe.pens.find((p) => p.penId === id)!, position: i + 1 }));
  const plan = plot.pages.flatMap((page) =>
    mode === 'combined' ? [{ page, pens: ordered, penId: null as number | null }] : ordered.filter(({ pen }) => page.marks.some((m) => m.penId === pen.penId)).map((entry) => ({ page, pens: [entry], penId: entry.pen.penId as number | null })),
  );
  if (plan.length > PLOT_POLICY.svgFiles) overLimit('PROCESSING_LIMIT', 'svgFiles', plan.length, PLOT_POLICY.svgFiles, 'items', 'Too many files. Plot fewer pages.');
  if (plot.metrics.estimatedSvgBytes > PLOT_POLICY.svgTotalBytes) overLimit('PROCESSING_LIMIT', 'svgTotalBytes', plot.metrics.estimatedSvgBytes, PLOT_POLICY.svgTotalBytes, 'bytes', 'The plot files would be larger than 20 MiB.');
  const base = `${slug(meta.title)}-${meta.paper.toLowerCase()}-${FORMAT_WORD[meta.format]}`;
  const sheets = plot.pages.length;
  const out = plan.map(({ page, pens, penId }) => {
    const sheet = sheets > 1 ? `-sheet-${page.pageNumber}` : '';
    const pen = penId === null ? '' : `-pen-${pens[0]!.position}-${slug(pens[0]!.pen.label, 'pen')}`;
    return { filename: `${base}${sheet}${pen}.svg`, text: svgFor(plot, page, meta, pens, sheets), pageNumber: page.pageNumber, penId };
  });
  let total = 0;
  for (const f of out) total += new TextEncoder().encode(f.text).length;
  if (total > PLOT_POLICY.svgTotalBytes) overLimit('PROCESSING_LIMIT', 'svgTotalBytes', total, PLOT_POLICY.svgTotalBytes, 'bytes', 'The plot files would be larger than 20 MiB.');
  return out;
}
