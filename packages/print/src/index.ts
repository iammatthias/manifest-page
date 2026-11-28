export * from './types';
export { PRINT_POLICY, ENGINE_VERSION, DOMAINS } from './policy';
export { PrintError, type PrintErrorCode, type PrintErrorRecord, type LimitDetails } from './errors';
export { canonicalBytes, domainDigest, recipeDigest, proofDigest, layoutDigest, warningDigest, warningProjection } from './digest';
export { parseRecipe, parseRecipeText, parseProofSettings, normalizeRecipe, defaultRecipe, type RecipeBinding } from './parse';
export {
  paperSize,
  sheetSize,
  pageSize,
  isValidPageCount,
  bookletPageCount,
  impose,
  miniGuides,
  sheetGuides,
  safePanelBox,
  contentBoxes,
  printInstructions,
  MINI8_ROWS,
  type Size,
  type Duplex,
  type FoldingStep,
  type PrintInstructions,
} from './geometry';
export { STYLES, styleVersion, defaultBodyMilliPt, bodyFloorMilliPt, type StyleProfile, type FontRole } from './styles';
export { unitsToUm, milliPtToUm, linePitchUm, type TextMeasurer, type FontFace, type ShapedGlyph, type ShapeResult } from './measure';
export { placeImage, effectivePpiMilli, imageQuality, printedSize, PRINT_TREATED_WIDTH, DEFAULT_PLACEMENT, type PlacementSettings, type ResolvedImage } from './images';
export { buildSourceModel, type SourceModel, type Block } from './source';
export {
  composeEdition,
  shortFingerprint,
  type Composition,
  type EditionSource,
  type EngineOptions,
  type CancelSignal,
  type PrintLimits,
  type OverflowReport,
  type OverflowChoice,
} from './compose';
export { composeProof, calibrationRuler, PROOF_STYLE_VERSION, type ProofComposition } from './proof';
export { checkCoverage, type CoverageReport, type CoverageProblem, type OverflowCoverage } from './coverage';
export { previewWindow, requirePhysicalView, outputGate, toPreparation, type Preview, type OutputGate } from './preview';
export * from './plot/index';
