/**
 * Text for people who cannot see the sheet previews (MP-PRT-021): what each sheet side holds
 * and in which orientation, and each page's text in reading order. Edition text is returned as
 * plain strings for `textContent`.
 */
import type { LogicalPage, PrintPlan, SheetSide } from '@manifest/print';

const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** "Sheet 1, front: pages 4 and 1, left to right." with rows and turned panels named. */
export function describeSheet(side: SheetSide, plan: Pick<PrintPlan, 'format' | 'pages'>): string {
  const blank = (n: number) => (plan.pages[n - 1]?.blank ? ' (blank)' : '');
  const name = `Sheet ${side.sheetNumber}, ${side.side}`;
  if (plan.format === 'reading') return `${name}: page ${side.panels[0]!.pageNumber}${blank(side.panels[0]!.pageNumber)}.`;
  const rows = new Map<number, SheetSide['panels']>();
  for (const p of side.panels) rows.set(p.box.yUm, [...(rows.get(p.box.yUm) ?? []), p]);
  const parts = [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, panels], i, all) => {
      const sorted = [...panels].sort((a, b) => a.box.xUm - b.box.xUm);
      const pages = list(sorted.map((p) => `${p.pageNumber}${blank(p.pageNumber)}`));
      const turned = sorted.every((p) => p.rotation === 180) ? ', upside down' : '';
      const where = all.length > 1 ? (i === 0 ? 'top row' : 'bottom row') : 'left to right';
      return all.length > 1 ? `${where}, left to right: pages ${pages}${turned}` : `pages ${pages}, ${where}${turned}`;
    });
  return `${name}: ${parts.join('; ')}.`;
}

/** The page's content text in reading order, with generated text (folios, cover, colophon) after it. */
export function pageText(page: LogicalPage): { content: string; generated: string } {
  let content = '';
  const generated: string[] = [];
  let lastNode = -1;
  let lastY = 0;
  for (const c of page.commands) {
    if (c.kind !== 'glyphRun') continue;
    if (c.purpose !== 'content') {
      generated.push(c.text.trim());
      continue;
    }
    // Runs keep their source whitespace, so they join directly. A new text node on a new line
    // starts a new line here too; one on the same line (bold inside a sentence) does not.
    const node = c.sourceRange!.nodeIndex;
    const y = c.glyphs[0]?.yUm ?? lastY;
    content += lastNode !== -1 && node !== lastNode && y !== lastY ? `\n${c.text}` : c.text;
    lastNode = node;
    lastY = y;
  }
  const tidy = (s: string) => s.replace(/[ \t\r\f]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  return { content: tidy(content), generated: generated.filter(Boolean).join(' ') };
}

export function describePage(page: LogicalPage): string {
  if (page.blank) return `Page ${page.pageNumber}: blank.`;
  const images = page.commands.filter((c) => c.kind === 'raster').length;
  return `Page ${page.pageNumber}${images > 0 ? `, ${images === 1 ? 'one image' : `${images} images`}` : ''}.`;
}
