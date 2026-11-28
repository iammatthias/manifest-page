/** The widths and treatments the experiment renders, shared by build.ts and page.ts. */

export const WIDTHS = [480, 720, 1080] as const;
export const TONE_MAP_WIDTHS = [64, 96, 128, 192, 256] as const;
export const TONE_MAP_SHOWN = [96, 128, 192];
export const TONE_MAP_LINES = 120;

export type Treatment = { id: string; label: string; group: 'today' | '1-bit' | 'halftone' | '2-bit' | 'continuous' | 'tone map' };
export const TREATMENTS: Treatment[] = [
  { id: 'today', label: 'Today, 16 KB target', group: 'today' },
  { id: 'today-4k', label: 'Today, 4 KB target', group: 'today' },
  { id: 'threshold', label: 'Threshold', group: '1-bit' },
  { id: 'bayer4', label: 'Bayer 4×4', group: '1-bit' },
  { id: 'bayer8', label: 'Bayer 8×8', group: '1-bit' },
  { id: 'floyd', label: 'Floyd–Steinberg', group: '1-bit' },
  { id: 'atkinson', label: 'Atkinson', group: '1-bit' },
  { id: 'blue', label: 'Blue noise', group: '1-bit' },
  { id: 'atkinson-2x', label: 'Atkinson, 2× pixels', group: '1-bit' },
  { id: 'dots-fine', label: 'Dots, 4.2 px apart', group: 'halftone' },
  { id: 'dots-medium', label: 'Dots, 5.7 px apart', group: 'halftone' },
  { id: 'dots-coarse', label: 'Dots, 8.5 px apart', group: 'halftone' },
  { id: 'dots-unaligned', label: 'Dots, 5.75 px, off the pixel grid', group: 'halftone' },
  { id: 'atkinson-4', label: 'Atkinson, 4 tones', group: '2-bit' },
  { id: 'dots-4', label: 'Dots 5.7 px, 4 tones', group: '2-bit' },
  { id: 'duotone', label: 'Duotone WebP q30', group: 'continuous' },
  ...TONE_MAP_SHOWN.map((gw) => ({ id: `tm-${gw}`, label: `Dots drawn from a ${gw} px tone map`, group: 'tone map' as const })),
];

