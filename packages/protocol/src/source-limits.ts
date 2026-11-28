/**
 * The bounds on an image a writer chooses, before the optimizer turns it into an AssetRecord.
 * spec/policy.json limits.sourceImageBytes and timeouts.imageOptimizationAttempts. The pixel limit is
 * 50 megapixels, not the spec's 20 (factory/amendments.md, 2026-11-22), so current phone photos are
 * taken. One constant serves the optimizer that enforces them and system.describe that reports them.
 */
/**
 * `bytes` and `pixels` bound what asset.optimize takes from a caller; Studio itself never refuses a
 * picture for either (owner, 2026-11-23): it decodes a larger one at a reduced size first. `attempts`
 * is the spec's 12, which api.schema.json fixes for system.describe; Studio's own size search may run
 * up to 24 (adapters-browser media/search.ts MAX_ATTEMPTS) so that every picture fits.
 */
export const SOURCE_IMAGE_LIMITS = { bytes: 20_971_520, pixels: 50_000_000, attempts: 12 } as const;
