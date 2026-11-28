/**
 * A line-for-line TypeScript port of the integer geometry in spec/scripts/check_print_contracts.py,
 * kept separate from src/ so the engine is checked against the owner's reference rather than
 * against itself. Function names follow the Python.
 */
const PAPERS = { A4: [297000, 210000], A3: [420000, 297000] } as const;
type Paper = keyof typeof PAPERS;
type Fmt = 'mini8' | 'booklet' | 'reading';

const floorDiv = (a: number, b: number) => Math.floor(a / b);

export function page_geometry(paper: Paper, fmt: Fmt): [number, number, number, number] {
  const [width, height] = PAPERS[paper];
  if (fmt === 'mini8') return [floorDiv(width, 4), floorDiv(height, 2), width, height];
  if (fmt === 'booklet') return [floorDiv(width, 2), height, width, height];
  return [height, width, height, width];
}

export function impose(paper: Paper, fmt: Fmt, pages: number) {
  const [pw, ph, sw, sh] = page_geometry(paper, fmt);
  const panel = (page: number, x: number, y: number, rotation = 0) => ({ pageNumber: page, box: { xUm: x, yUm: y, widthUm: pw, heightUm: ph }, rotation });
  const side = (sheet: number, face: string, panels: ReturnType<typeof panel>[]) => ({ sheetNumber: sheet, side: face, widthUm: sw, heightUm: sh, panels, guides: [] as unknown[] });
  if (fmt === 'mini8') {
    const rows = [
      [7, 6, 5, 4],
      [8, 1, 2, 3],
    ];
    return [side(1, 'front', rows.flatMap((rowPages, row) => rowPages.map((page, column) => panel(page, column * pw, row * ph, row === 0 ? 180 : 0))))];
  }
  if (fmt === 'booklet') {
    const result = [];
    for (let i = 0; i < floorDiv(pages, 4); i++) {
      result.push(side(i + 1, 'front', [panel(pages - 2 * i, 0, 0), panel(1 + 2 * i, pw, 0)]));
      result.push(side(i + 1, 'back', [panel(2 + 2 * i, 0, 0), panel(pages - 1 - 2 * i, pw, 0)]));
    }
    return result;
  }
  return Array.from({ length: pages }, (_, i) => side(i + 1, 'front', [panel(i + 1, 0, 0)]));
}

export function mini_guides(paper: Paper) {
  const [width, height] = PAPERS[paper];
  return {
    verticalFolds: [floorDiv(width, 4), floorDiv(width, 2), floorDiv(3 * width, 4)],
    horizontalFold: floorDiv(height, 2),
    slit: { from: { xUm: floorDiv(width, 4), yUm: floorDiv(height, 2) }, to: { xUm: floorDiv(3 * width, 4), yUm: floorDiv(height, 2) } },
  };
}

type Box = { xUm: number; yUm: number; widthUm: number; heightUm: number };

export function safe_panel_box(side: { widthUm: number; heightUm: number }, panel: { box: Box; rotation: number }, sheet_inset: number, panel_margin: number): Box {
  const { xUm: x, yUm: y, widthUm: w, heightUm: h } = panel.box;
  const left = Math.max(x + panel_margin, sheet_inset);
  const top = Math.max(y + panel_margin, sheet_inset);
  const right = Math.min(x + w - panel_margin, side.widthUm - sheet_inset);
  const bottom = Math.min(y + h - panel_margin, side.heightUm - sheet_inset);
  if (right <= left || bottom <= top) throw new Error('No printable panel area');
  if (panel.rotation === 0) return { xUm: left - x, yUm: top - y, widthUm: right - left, heightUm: bottom - top };
  if (panel.rotation === 180) return { xUm: w - (right - x), yUm: h - (bottom - y), widthUm: right - left, heightUm: bottom - top };
  throw new Error('Fixture only supports core imposition rotations');
}

type Crop = { xMillionths: number; yMillionths: number; widthMillionths: number; heightMillionths: number };

export function validate_crop(crop: Crop) {
  for (const k of ['xMillionths', 'yMillionths'] as const) if (!Number.isInteger(crop[k]) || crop[k] < 0 || crop[k] > 1000000) throw new Error('crop');
  for (const k of ['widthMillionths', 'heightMillionths'] as const) if (!Number.isInteger(crop[k]) || crop[k] < 1 || crop[k] > 1000000) throw new Error('crop');
  if (crop.xMillionths + crop.widthMillionths > 1000000 || crop.yMillionths + crop.heightMillionths > 1000000) throw new Error('Crop exceeds source raster');
  return crop;
}

export function effective_ppi_milli(width_px: number, height_px: number, crop: Crop, width_um: number, height_um: number, rotation = 0): number {
  validate_crop(crop);
  let retained_width = BigInt(width_px * crop.widthMillionths);
  let retained_height = BigInt(height_px * crop.heightMillionths);
  if (rotation === 90 || rotation === 270) [retained_width, retained_height] = [retained_height, retained_width];
  const a = (retained_width * 25400n) / (1000n * BigInt(width_um));
  const b = (retained_height * 25400n) / (1000n * BigInt(height_um));
  return Number(a < b ? a : b);
}

export const quality = (ppi_milli: number) => (ppi_milli < 150000 ? 'severe' : ppi_milli < 200000 ? 'warning' : 'normal');

type Raster = { slotBox: Box; box: Box; sourceCrop: Crop; rotation: number };

/** Throws on the reference's rejections. */
export function validate_raster(command: Raster, width_px: number, height_px: number, fit = 'contain', zoom = 1000000) {
  const crop = validate_crop(command.sourceCrop);
  const slot = command.slotBox;
  const paint = command.box;
  if (paint.xUm < slot.xUm || paint.yUm < slot.yUm || paint.xUm + paint.widthUm > slot.xUm + slot.widthUm || paint.yUm + paint.heightUm > slot.yUm + slot.heightUm) {
    throw new Error('Painted image exceeds its allocated slot');
  }
  if (fit === 'cover' && JSON.stringify(paint) !== JSON.stringify(slot)) throw new Error('Cover must fill the image slot');
  if (fit === 'contain' && zoom === 1000000 && !(crop.xMillionths === 0 && crop.yMillionths === 0 && crop.widthMillionths === 1000000 && crop.heightMillionths === 1000000)) {
    throw new Error('Unzoomed contain retains the full source');
  }
  let source_width = BigInt(width_px * crop.widthMillionths);
  let source_height = BigInt(height_px * crop.heightMillionths);
  if (command.rotation === 90 || command.rotation === 270) [source_width, source_height] = [source_height, source_width];
  let error = BigInt(paint.widthUm) * source_height - BigInt(paint.heightUm) * source_width;
  if (error < 0n) error = -error;
  if (error > source_width + source_height) throw new Error('Painted image distorts the retained source aspect ratio');
  return command;
}

type PlanLike = {
  paper: Paper;
  format: Fmt;
  pages: { pageNumber: number; widthUm: number; heightUm: number; commands: any[] }[];
  sheetSides: { guides: unknown[] }[];
  fonts: { digest: string; faceIndex: number }[];
  coverage: { coveredUtf16Units: number; sourceUtf16Units: number; coveredImageOccurrences: number; imageOccurrences: number; imageOccurrenceIds: number[] };
};

/** validate_plan without the schema step (schema checks run separately through ajv). */
export function validate_plan(value: PlanLike, planBytes: number) {
  if (planBytes > 33554432) throw new Error('Plan bytes exceed bound');
  const expected = impose(value.paper, value.format, value.pages.length);
  if (JSON.stringify(value.sheetSides.map((s) => ({ ...s, guides: [] }))) !== JSON.stringify(expected)) {
    throw new Error('Plan imposition does not match its page count and format');
  }
  if (JSON.stringify(value.pages.map((p) => p.pageNumber)) !== JSON.stringify(value.pages.map((_, i) => i + 1))) throw new Error('Logical pages must be complete and ordered');
  const fonts = new Set(value.fonts.map((f) => `${f.digest}/${f.faceIndex}`));
  let glyphs = 0;
  const images: number[] = [];
  const [pw, ph] = page_geometry(value.paper, value.format);
  for (const page of value.pages) {
    if (page.widthUm !== pw || page.heightUm !== ph) throw new Error('Logical page geometry differs from paper/format');
    for (const command of page.commands) {
      if (command.kind === 'glyphRun') {
        glyphs += command.glyphs.length;
        if (!fonts.has(`${command.fontDigest}/${command.faceIndex}`)) throw new Error('Unresolved pinned font');
        const span = command.sourceRange;
        if (span !== null && span.endUtf16 <= span.startUtf16) throw new Error('Empty or reversed source range');
        for (const glyph of command.glyphs) {
          if (glyph.clusterEndUtf16 <= glyph.clusterStartUtf16) throw new Error('Empty or reversed glyph cluster');
          if (span !== null && !(span.startUtf16 <= glyph.clusterStartUtf16 && glyph.clusterStartUtf16 < glyph.clusterEndUtf16 && glyph.clusterEndUtf16 <= span.endUtf16)) {
            throw new Error('Glyph cluster escapes source range');
          }
        }
      } else if (command.kind === 'raster') {
        validate_crop(command.sourceCrop);
        images.push(command.occurrenceId);
      }
    }
  }
  if (glyphs > 300000 || images.length > 256) throw new Error('Aggregate plan resource limit exceeded');
  const coverage = value.coverage;
  if (coverage.coveredUtf16Units !== coverage.sourceUtf16Units || coverage.coveredImageOccurrences !== coverage.imageOccurrences) throw new Error('Source coverage is incomplete');
  if (JSON.stringify([...images].sort((a, b) => a - b)) !== JSON.stringify([...coverage.imageOccurrenceIds].sort((a, b) => a - b))) {
    throw new Error('Image coverage and actual commands differ');
  }
  return value;
}
