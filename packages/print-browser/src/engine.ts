/**
 * The computing half of print: fonts, shaping and composition. The browser loads it only inside
 * the print Worker; Bun and tests import it directly. Page code imports the package root instead.
 */
export { FONT_MANIFEST, BUNDLE_DIGEST, SHAPER, fileForFont, fileDigest, primaryFonts, fallbacksFor, loadVerified, type FontFileEntry, type FontManifest, type FontSource } from './fonts';
export { createMeasurer, FontMeasurer, scriptOf } from './measurer';
export { runJob, measurerFor, outlinesOf, type JobOptions } from './job';
export { inProcessRunner } from './in-process';
export { FONT_URLS } from './font-urls';
