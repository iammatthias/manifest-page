/**
 * The wire shapes of spec/schemas/print.schema.json, one type per `$defs` entry. Physical
 * lengths are integer micrometres (Um), type sizes integer milli-points (MilliPt) and ratios
 * integer millionths. Every plan the engine emits validates against the schema.
 */
import type { Hash } from '@manifest/content/reader';

export type { Hash };

export type Paper = 'A4' | 'A3';
export type Format = 'mini8' | 'booklet' | 'reading';
export type StyleId = 'literary' | 'dispatch' | 'gallery';
export type Rotation = 0 | 90 | 180 | 270;
export type Direction = 'ltr' | 'rtl';
/** `#RRGGBB` with upper-case hex digits. */
export type Color = string;

export type Rect = { xUm: number; yUm: number; widthUm: number; heightUm: number };
export type Point = { xUm: number; yUm: number };
export type CropRect = { xMillionths: number; yMillionths: number; widthMillionths: number; heightMillionths: number };

export type Fit = 'contain' | 'cover';

export type ImagePlacement = {
  occurrenceId: number;
  assetHash: Hash;
  fit: Fit;
  focalXMillionths: number;
  focalYMillionths: number;
  zoomMillionths: number;
};

export type PrintRecipe = {
  v: 1;
  kind: 'print-recipe';
  editionHash: Hash;
  documentHash: Hash;
  paper: Paper;
  format: Format;
  style: StyleId;
  bodyMilliPt: number;
  lineHeightMillionths: number;
  sheetInsetUm: number;
  panelMarginUm: number;
  showPageNumbers: boolean;
  showGuides: boolean;
  includeColophon: boolean;
  imagePlacements: ImagePlacement[];
  acknowledgedWarnings: Hash[];
};

export type RecipeWarningProjection = Omit<PrintRecipe, 'acknowledgedWarnings'>;

export type WarningContext = {
  sourceHash: Hash;
  recipeProjection: RecipeWarningProjection;
  diagnosticCode: string;
  sourceOccurrence: number | null;
  affectedGeometry: Rect | null;
  fontBundleDigest: Hash;
  engineVersion: string;
  styleVersion: string;
};

export type ProofSettings = {
  v: 1;
  kind: 'print-proof-settings';
  paper: Paper;
  format: Format;
  logicalPages: number;
  sheetInsetUm: number;
  panelMarginUm: number;
  showGuides: boolean;
};

/** Source binding for print.prepare (API `Source`). */
export type Source = { sessionId: string | null; snapshotHash: Hash; editionHash: Hash };
export type SourceBinding = { snapshotHash: Hash; editionHash: Hash; documentHash: Hash };

export type SourceRange = { nodeIndex: number; startUtf16: number; endUtf16: number };
export type FontRef = { fontId: string; digest: Hash; faceIndex: number };

export type Glyph = {
  glyphId: number;
  xUm: number;
  yUm: number;
  advanceUm: number;
  clusterStartUtf16: number;
  clusterEndUtf16: number;
};

export type RunPurpose = 'content' | 'folio' | 'colophon' | 'proof';

export type GlyphRun = {
  kind: 'glyphRun';
  purpose: RunPurpose;
  /** Non-null exactly when purpose is `content`. Cluster offsets are absolute within this node's text. */
  sourceRange: SourceRange | null;
  text: string;
  fontDigest: Hash;
  faceIndex: number;
  fontSizeMilliPt: number;
  direction: Direction;
  color: Color;
  glyphs: Glyph[];
};

export type RasterBox = {
  kind: 'raster';
  occurrenceId: number;
  assetHash: Hash;
  slotBox: Rect;
  box: Rect;
  sourceCrop: CropRect;
  rotation: Rotation;
};

export type RulePurpose = 'content' | 'fold' | 'cut' | 'trim' | 'calibration';
export type Rule = { kind: 'rule'; purpose: RulePurpose; from: Point; to: Point; widthUm: number; color: Color };

export type DrawCommand = GlyphRun | RasterBox | Rule;

export type LogicalPage = {
  pageNumber: number;
  widthUm: number;
  heightUm: number;
  contentBox: Rect;
  blank: boolean;
  commands: DrawCommand[];
};

export type PanelPlacement = { pageNumber: number; box: Rect; rotation: Rotation };

export type SheetSide = {
  sheetNumber: number;
  side: 'front' | 'back';
  widthUm: number;
  heightUm: number;
  panels: PanelPlacement[];
  guides: Rule[];
};

export type SourceCoverage = {
  textNodes: number;
  sourceUtf16Units: number;
  coveredUtf16Units: number;
  imageOccurrences: number;
  coveredImageOccurrences: number;
  sourceRanges: SourceRange[];
  imageOccurrenceIds: number[];
};

export type ImageQuality = 'normal' | 'warning' | 'severe';

export type ImageMetric = {
  occurrenceId: number;
  assetHash: Hash;
  sourceWidthPx: number;
  sourceHeightPx: number;
  crop: CropRect;
  printedWidthUm: number;
  printedHeightUm: number;
  effectivePpiMilli: number;
  quality: ImageQuality;
  acknowledged: boolean;
};

export type Metrics = {
  logicalPages: number;
  sheetSides: number;
  sheets: number;
  blankPages: number;
  glyphs: number;
  imageOccurrences: number;
  layoutCandidates: number;
  planBytes: number;
  previewRasterBytes: number;
  minimumBodyMilliPt: number;
  missingGlyphs: number;
  overflowItems: number;
  imageMetrics: ImageMetric[];
};

export type Severity = 'info' | 'warning' | 'error';

export type Diagnostic = {
  code: string;
  message: string;
  severity: Severity;
  fieldPath: string | null;
  occurrenceId: number | null;
  warningId: Hash | null;
  requiresAcknowledgement: boolean;
  acknowledged: boolean;
};

export type JobKind = 'edition' | 'proof';

export type PrintPlan = {
  v: 1;
  kind: 'print-plan';
  jobKind: JobKind;
  documentHash: Hash | null;
  recipeDigest: Hash;
  fontBundleDigest: Hash;
  engineVersion: string;
  styleVersion: string;
  paper: Paper;
  format: Format;
  fonts: FontRef[];
  pages: LogicalPage[];
  sheetSides: SheetSide[];
  coverage: SourceCoverage;
};

export type PreparationState = 'ready' | 'blocked';

export type Preparation = {
  printJobId: string;
  kind: JobKind;
  state: PreparationState;
  source: SourceBinding | null;
  recipe: PrintRecipe | null;
  proofSettings: ProofSettings | null;
  recipeDigest: Hash;
  layoutDigest: Hash;
  fontBundleDigest: Hash;
  engineVersion: string;
  styleVersion: string;
  metrics: Metrics;
  diagnostics: Diagnostic[];
};

export type PreviewView = 'reading' | 'imposed';
