/**
 * manifest.page's own line icons: one 20-unit grid, one 1.5 stroke, round ends, no fill.
 * Each icon is a list of path data. Astro and Svelte render iconMarkup(); plain DOM uses createIcon().
 * An icon is decorative unless it is given a label; a button that holds only an icon carries the label
 * itself (aria-label), so the icon stays decorative there.
 */

/** A dot: a circle of radius 1 at (x, y), which the 1.5 stroke fills. */
const dot = (x: number, y: number) => `M${x + 1} ${y}a1 1 0 1 1-2 0 1 1 0 0 1 2 0z`;

export const ICONS = {
  menu: ['M3.5 6h13', 'M3.5 10h13', 'M3.5 14h13'],
  lock: ['M5.5 9h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z', 'M7 9V6.5a3 3 0 0 1 6 0V9'],
  // Two ways, one back: Switch account (DESIGN 33.6).
  switch: ['M4 7h11.5', 'M12.5 4l3 3-3 3', 'M16 13H4.5', 'M7.5 10l-3 3 3 3'],
  refresh: ['M15.5 8A6 6 0 0 0 4.7 6.3', 'M4.5 3v3.5H8', 'M4.5 12a6 6 0 0 0 10.8 1.7', 'M15.5 17v-3.5H12'],
  trash: ['M3.5 5.5h13', 'M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5', 'M5.5 5.5l.8 10.6a1 1 0 0 0 1 .9h5.4a1 1 0 0 0 1-.9l.8-10.6'],
  docs: ['M5.5 3.5h6l3 3v10h-9z', 'M11.5 3.5v3h3', 'M7.5 10.5h5', 'M7.5 13.5h5'],
  passkey: ['M8 9.5a3 3 0 1 1 0-6 3 3 0 0 1 0 6z', 'M3 16.5v-1a4 4 0 0 1 4-4h2', 'M14 10.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z', 'M14 14.5v3', 'M14 16h1.5'],
  home: ['M3 9.5L10 3.5l7 6', 'M5 8v8.5h3.5v-5h3v5H15V8'],
  shelf: ['M2.5 16.5h15', 'M4.5 16.5v-11h3v11', 'M9 16.5v-9h3v9', 'M13.4 16.2l1.7-8.6 2.6.5-1.7 8.6'],
  write: ['M4 16l.7-3.3 8.6-8.6a1.6 1.6 0 0 1 2.3 0l.3.3a1.6 1.6 0 0 1 0 2.3l-8.6 8.6z', 'M11.9 5.5l2.6 2.6'],
  preview: ['M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z', 'M12.25 10a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0z'],
  markdown: [
    'M4 5h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 15H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 5z',
    'M5.5 12.5v-5l2 2.5 2-2.5v5',
    'M13.5 7.5v5',
    'M11.75 10.75l1.75 1.75 1.75-1.75',
  ],
  publish: ['M10 12.5v-9', 'M6.5 7L10 3.5 13.5 7', 'M3.5 11v4a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-4'],
  'text-style': ['M2.5 15.5l3.75-10 3.75 10', 'M3.9 11.75h4.7', 'M17 10.5v5', 'M17 13.25a2.1 2.1 0 1 1-4.2 0 2.1 2.1 0 0 1 4.2 0z'],
  bold: ['M6 4.5h4.5a2.75 2.75 0 0 1 0 5.5H6z', 'M6 10h5.25a2.75 2.75 0 0 1 0 5.5H6z'],
  italic: ['M9 4.5h6', 'M5 15.5h6', 'M12 4.5l-4 11'],
  link: ['M8.6 11.4a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.9.9', 'M11.4 8.6a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.9-.9'],
  quote: ['M4.5 4.5v11', 'M8.5 6.5h7', 'M8.5 10h7', 'M8.5 13.5h4.5'],
  'bullet-list': [dot(4.5, 6), dot(4.5, 10), dot(4.5, 14), 'M8 6h8.5', 'M8 10h8.5', 'M8 14h8.5'],
  'numbered-list': ['M3.25 4.5h1.25v3.5', 'M3.25 8h2.5', 'M3.25 12a1.2 1.2 0 0 1 2.4.2c0 .9-2.4 1.6-2.4 3.3h2.5', 'M8.5 6h8', 'M8.5 10h8', 'M8.5 14h8'],
  code: ['M7 6l-4 4 4 4', 'M13 6l4 4-4 4', 'M11 4.5l-2 11'],
  image: [
    'M4.5 3.5h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z',
    'M3.5 13.5l3.75-3.75 3.25 3.25 2-2 4 4',
    'M14 7.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0z',
  ],
  rule: ['M5 4.5h7', 'M2.5 10h15', 'M5 15.5h9'],
  undo: ['M7.5 4.5L4 8l3.5 3.5', 'M4 8h7.5a4 4 0 0 1 0 8H9'],
  redo: ['M12.5 4.5L16 8l-3.5 3.5', 'M16 8H8.5a4 4 0 0 0 0 8H11'],
  more: [dot(5, 10), dot(10, 10), dot(15, 10)],
  close: ['M5 5l10 10', 'M15 5L5 15'],
  copy: [
    'M8.5 7.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z',
    'M12.5 5.5v-1a1 1 0 0 0-1-1h-7a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h1',
  ],
  download: ['M10 3.5V13', 'M6 9l4 4 4-4', 'M4 16.5h12'],
  open: ['M11.5 3.5h5v5', 'M16.5 3.5L9 11', 'M14.5 11.5v4a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4'],
  check: ['M4 10.5l3.75 3.75L16 6'],
  warning: ['M8.7 4.25a1.5 1.5 0 0 1 2.6 0l6 10.5a1.5 1.5 0 0 1-1.3 2.25H4a1.5 1.5 0 0 1-1.3-2.25z', 'M10 8.5V12', 'M10 14.5h.01'],
  print: ['M5.5 7.5v-4h9v4', 'M5.5 14h-2a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1h-2', 'M5.5 11.5h9v5h-9z'],
  save: ['M4.5 3.5h9l3 3v9a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z', 'M7 3.5v3.5h5.5V3.5', 'M6.5 16.5v-5h7v5'],
  settings: ['M3.5 6.5h6.5', 'M14.5 6.5h2', 'M3.5 13.5h2', 'M9.5 13.5h7', 'M14.5 6.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0z', 'M9.5 13.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0z'],
  caret: ['M6.5 8.5l3.5 3.5 3.5-3.5'],
  back: ['M8.5 4.5L3 10l5.5 5.5', 'M3 10h14'],
  previous: ['M12.5 4.5L7 10l5.5 5.5'],
  next: ['M7.5 4.5L13 10l-5.5 5.5'],
  'zoom-in': ['M13.5 8.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z', 'M12.1 12.1l4.4 4.4', 'M8.5 6v5', 'M6 8.5h5'],
  'zoom-out': ['M13.5 8.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0z', 'M12.1 12.1l4.4 4.4', 'M6 8.5h5'],
  fold: ['M3.5 5l6.5 1.5v10L3.5 15z', 'M10 6.5L16.5 5v10L10 16.5'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

const SVG = 'http://www.w3.org/2000/svg';
const ATTRIBUTES = { viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`);

function labelAttributes(label?: string): Record<string, string> {
  return label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label };
}

/** The icon as SVG markup, for Astro's set:html and Svelte's {@html}. */
export function iconMarkup(name: IconName, label?: string): string {
  const attributes = { class: 'mp-icon', 'data-icon': name, ...ATTRIBUTES, ...labelAttributes(label), focusable: 'false' };
  const open = Object.entries(attributes).map(([key, value]) => `${key}="${escape(value)}"`).join(' ');
  return `<svg ${open}>${ICONS[name].map((d) => `<path d="${d}"/>`).join('')}</svg>`;
}

/** The icon as an element. */
export function createIcon(doc: Document, name: IconName, label?: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg') as SVGSVGElement;
  for (const [key, value] of Object.entries({ class: 'mp-icon', 'data-icon': name, ...ATTRIBUTES, ...labelAttributes(label), focusable: 'false' })) svg.setAttribute(key, value);
  for (const d of ICONS[name]) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}
