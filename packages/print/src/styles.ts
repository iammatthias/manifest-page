/**
 * The three app-owned print styles (MP-PRT-011) as data. Ratios are millionths; spacing is in
 * millionths of the body line pitch so it scales with the chosen size. Font IDs name faces the
 * measurer must supply; the browser bundle maps them to font files.
 */
import { PRINT_POLICY } from './policy';
import type { Format, Paper, StyleId } from './types';

export type FontRole = 'body' | 'italic' | 'bold' | 'boldItalic' | 'heading' | 'mono' | 'furniture' | 'masthead';

export type StyleProfile = {
  id: StyleId;
  version: string;
  /** Visible name. */
  name: string;
  fonts: Readonly<Record<FontRole, string>>;
  /** Body size range before the format floor applies. */
  bodyMinMilliPt: number;
  bodyMaxMilliPt: number;
  /** h1 to h6 size as millionths of the body size; never below body size. */
  headingScale: readonly [number, number, number, number, number, number];
  headingLineHeightMillionths: number;
  /** Space above a heading and below a paragraph, in millionths of the body line pitch. */
  headingGapMillionths: number;
  paragraphGapMillionths: number;
  /** Space around images and rules. */
  figureGapMillionths: number;
  /** Indent per list or quote level, in millionths of the body size's em. */
  indentEmMillionths: number;
  /** A vertical rule beside quotations. */
  quoteRule: boolean;
  /** Largest body image height as millionths of the page's content height. */
  imageMaxHeightMillionths: number;
  /** The first image, when it is the first block, goes on the front cover. */
  imageLedCover: boolean;
  /** Cover title size as millionths of the body size. */
  mastheadScale: number;
  folioMilliPt: number;
  ink: string;
  rule: string;
};

const serif = { body: 'serif', italic: 'serif-italic', bold: 'serif-bold', boldItalic: 'serif-bold-italic' } as const;
const sans = { body: 'sans', italic: 'sans-italic', bold: 'sans-bold', boldItalic: 'sans-bold-italic' } as const;

export const STYLES: Readonly<Record<StyleId, StyleProfile>> = {
  literary: {
    id: 'literary',
    version: 'literary/1',
    name: 'Literary',
    fonts: { ...serif, heading: 'serif-bold', mono: 'mono', furniture: 'serif-italic', masthead: 'serif-bold' },
    bodyMinMilliPt: 9_000,
    bodyMaxMilliPt: 24_000,
    headingScale: [1_800_000, 1_500_000, 1_250_000, 1_100_000, 1_000_000, 1_000_000],
    headingLineHeightMillionths: 1_200_000,
    headingGapMillionths: 1_000_000,
    paragraphGapMillionths: 600_000,
    figureGapMillionths: 800_000,
    indentEmMillionths: 1_500_000,
    quoteRule: true,
    imageMaxHeightMillionths: 450_000,
    imageLedCover: false,
    mastheadScale: 2_400_000,
    folioMilliPt: 8_000,
    ink: '#000000',
    rule: '#000000',
  },
  dispatch: {
    id: 'dispatch',
    version: 'dispatch/1',
    name: 'Dispatch',
    fonts: { ...sans, heading: 'sans-bold', mono: 'mono', furniture: 'mono', masthead: 'sans-bold' },
    bodyMinMilliPt: 9_000,
    bodyMaxMilliPt: 24_000,
    headingScale: [1_500_000, 1_300_000, 1_150_000, 1_050_000, 1_000_000, 1_000_000],
    headingLineHeightMillionths: 1_200_000,
    headingGapMillionths: 600_000,
    paragraphGapMillionths: 350_000,
    figureGapMillionths: 500_000,
    indentEmMillionths: 1_200_000,
    quoteRule: true,
    imageMaxHeightMillionths: 350_000,
    imageLedCover: false,
    mastheadScale: 2_000_000,
    folioMilliPt: 8_000,
    ink: '#000000',
    rule: '#000000',
  },
  gallery: {
    id: 'gallery',
    version: 'gallery/1',
    name: 'Gallery',
    fonts: { ...serif, heading: 'sans', mono: 'mono', furniture: 'sans', masthead: 'sans' },
    bodyMinMilliPt: 9_000,
    bodyMaxMilliPt: 24_000,
    headingScale: [1_400_000, 1_250_000, 1_100_000, 1_000_000, 1_000_000, 1_000_000],
    headingLineHeightMillionths: 1_250_000,
    headingGapMillionths: 1_200_000,
    paragraphGapMillionths: 500_000,
    figureGapMillionths: 1_200_000,
    indentEmMillionths: 1_500_000,
    quoteRule: false,
    imageMaxHeightMillionths: 650_000,
    imageLedCover: true,
    mastheadScale: 2_000_000,
    folioMilliPt: 8_000,
    ink: '#000000',
    rule: '#000000',
  },
};

/** The plan's styleVersion: print profile plus style version. */
export const styleVersion = (style: StyleId) => `${PRINT_POLICY.profileVersion}:${STYLES[style].version}`;

/**
 * Default body sizes (MP-PRT-009): 9.5 pt A4 mini, 10.5 pt A3 mini and A4 booklet, 11 pt for
 * A3 booklet and for reading on either paper.
 */
export function defaultBodyMilliPt(paper: Paper, format: Format): number {
  if (format === 'mini8') return paper === 'A4' ? 9_500 : 10_500;
  if (format === 'booklet') return paper === 'A4' ? 10_500 : 11_000;
  return 11_000;
}

/** The smallest body size a candidate may use: the format floor or the style minimum, whichever is larger. */
export const bodyFloorMilliPt = (style: StyleId, format: Format) =>
  Math.max(PRINT_POLICY.bodyFloorMilliPt[format], STYLES[style].bodyMinMilliPt);
