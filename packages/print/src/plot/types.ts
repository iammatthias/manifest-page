/**
 * The plotter shapes of spec/schemas/print-export.schema.json (the GX2 extension), one type per
 * `$defs` entry the engine produces or consumes. Lengths are integer micrometres, ratios integer
 * millionths, colours `#RRGGBB` in upper case.
 */
import type { Color, Diagnostic, Hash, Point, PreviewView, SourceBinding } from '../types';

export type Pen = { penId: number; label: string; color: Color; widthUm: number };

export type ImageDitherSettings = {
  occurrenceId: number;
  enabled: boolean;
  brightnessMillionths: number;
  contrastMillionths: number;
  invert: boolean;
};

export type TextTreatment = { mode: 'outlines' | 'singleLine'; fontDigest: Hash | null; fill: 'none' | 'hatch' };

export type SpeedModel = {
  id: string;
  drawUmPerSecond: number;
  travelUmPerSecond: number;
  liftMilliseconds: number;
  penChangeMilliseconds: number;
};

export type DitherAlgorithm = 'ordered' | 'floyd-steinberg-serpentine';
export type MarkKind = 'hatch' | 'stipple';

export type PlotterRecipe = {
  v: 1;
  kind: 'plotter-recipe';
  layoutDigest: Hash;
  view: PreviewView;
  pens: Pen[];
  penOrder: number[];
  paperColor: Color;
  algorithm: DitherAlgorithm;
  mark: MarkKind;
  cellPitchUm: number;
  minimumMarkLengthUm: number;
  maximumCoverageMillionths: number;
  imageSettings: ImageDitherSettings[];
  textTreatment: TextTreatment;
  registrationMarks: boolean;
  simplifyToleranceUm: number;
  pathOrder: 'source' | 'nearest';
  allowReversal: boolean;
  speedModel: SpeedModel;
};

export type Polyline = { kind: 'polyline'; markId: number; penId: number; points: Point[] };
export type Stipple = { kind: 'stipple'; markId: number; penId: number; from: Point; to: Point };
export type PlotMark = Polyline | Stipple;

export type PlotterPage = { pageNumber: number; widthUm: number; heightUm: number; marks: PlotMark[] };

export type PlotterMetrics = {
  pages: number;
  pens: number;
  marks: number;
  segments: number;
  sampleCells: number;
  originalTravelUm: number;
  travelUm: number;
  drawUm: number;
  penLifts: number;
  colorChanges: number;
  estimatedDurationMilliseconds: number;
  durationIsEstimate: true;
  estimatedSvgBytes: number;
};

export type PlotterPreparation = {
  plotterJobId: string;
  printJobId: string;
  layoutDigest: Hash;
  view: PreviewView;
  recipeDigest: Hash;
  plotDigest: Hash;
  algorithmVersion: string;
  recipe: PlotterRecipe;
  state: 'ready' | 'blocked';
  metrics: PlotterMetrics;
  diagnostics: Diagnostic[];
};

export type PlotterPreview = {
  plotterJobId: string;
  plotDigest: Hash;
  view: PreviewView;
  offset: number;
  totalPages: number;
  pens: Pen[];
  penOrder: number[];
  paperColor: Color;
  pages: PlotterPage[];
};

export type SvgFile = {
  filename: string;
  mediaType: 'image/svg+xml';
  /** Unpadded Base64url. */
  bytes: string;
  byteLength: number;
  digest: Hash;
  pageNumber: number;
  penId: number | null;
};

export type SvgExport = {
  plotterJobId: string;
  plotDigest: Hash;
  source: SourceBinding | null;
  layoutDigest: Hash;
  view: PreviewView;
  recipe: PlotterRecipe;
  mode: 'combined' | 'perColor';
  files: SvgFile[];
  totalByteLength: number;
};

/** Glyph outlines by font digest: SVG path data in font units (y up), keyed by glyph ID. */
export type GlyphOutlines = Record<Hash, { unitsPerEm: number; glyphs: Record<number, string> }>;

/** Decoded image pixels: row-major RGBA, 8 bits a channel, not premultiplied. */
export type Raster = { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray };
