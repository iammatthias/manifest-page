/**
 * The print bounds from spec/policy.json `print`, as one table. test/policy.test.ts checks
 * every value against the spec file, so the two cannot drift apart.
 */
export const PRINT_POLICY = {
  profileVersion: 'manifest-print/1',
  paperSizesUm: { A4: [210_000, 297_000], A3: [297_000, 420_000] },
  formats: ['mini8', 'booklet', 'reading'],
  styles: ['literary', 'dispatch', 'gallery'],
  recipeBytes: 65_536,
  planBytes: 33_554_432,
  logicalPages: 64,
  bookletPages: 32,
  previewPageLimit: 4,
  previewRasterBytes: 33_554_432,
  layoutCandidates: 64,
  glyphs: 300_000,
  imageOccurrences: 256,
  layoutDeadlineMs: 15_000,
  cancelAckMs: 500,
  defaultSheetInsetUm: 5_000,
  defaultPanelMarginUm: { mini8: 4_000, booklet: 8_000, reading: 15_000 },
  bodyFloorMilliPt: { mini8: 9_000, booklet: 10_000, reading: 10_000 },
  imageWarningPpi: 200,
  imageSevereWarningPpi: 150,
  normalDesktopTargetMs: 2_000,
  normalMobileTargetMs: 5_000,
} as const;

export const ENGINE_VERSION = 'manifest-print-engine/1';

/** Digest domains from API.md section 12 and the print schema's WarningContext comment. */
export const DOMAINS = {
  recipe: 'manifest:print-recipe:1',
  proof: 'manifest:print-proof:1',
  plan: 'manifest:print-plan:1',
  warning: 'manifest:print-warning:1',
} as const;
