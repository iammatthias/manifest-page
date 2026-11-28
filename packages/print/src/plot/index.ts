/** The pen-plotter extension (GX2): recipe, plan, image conversion and SVG files. */
export * from './types';
export { parsePlotterRecipe, defaultPlotterRecipe, plotterRecipeDigest, requireOutlinedText, PLOT_POLICY, PLOT_ALGORITHM_VERSION, PLOT_DOMAINS, GENERIC_SPEED } from './recipe';
export { composePlot, estimateSvgBytes, type PlotInput, type PlotOptions, type PlotComposition, type PlotLimits } from './compose';
export { plotSvgFiles, penLayerLabel, slug, type SvgMeta, type SvgOutput } from './svg';
export { dither, sampleCells, linearOf, effectiveColor, BAYER_4, type Rgb, type DitherJob } from './dither';
export { flattenPath, clipPolyline, simplify, hatchFill, placeInPanel, dashes } from './geometry';
export { nearestOrder, travelOf } from './order';
