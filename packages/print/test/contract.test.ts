/**
 * Parity with spec/print-contract-validation.json: the recipe, proof-settings, digest,
 * warning-ID and physical-view checks of check_print_contracts.py (PC-003 to PC-036,
 * PC-084 to PC-105, PC-113 to PC-119), run against this package's parsers and digests.
 */
import { describe, expect, test } from 'bun:test';
import { recordHash } from '@manifest/protocol';
import { layoutDigest, recipeDigest, warningDigest, warningProjection } from '../src/digest';
import { PrintError } from '../src/errors';
import { impose } from '../src/geometry';
import { parseProofSettings, parseRecipe, parseRecipeText } from '../src/parse';
import { requirePhysicalView } from '../src/preview';
import { PRINT_POLICY } from '../src/policy';
import type { PrintPlan, PrintRecipe, Rect } from '../src/types';
import { FIXTURE_DOCUMENT, FIXTURE_EDITION, readJson } from './fixtures';
import { schemaErrors } from './schema';

const REPORT = readJson('print-contract-validation.json');
const EDITION_HASH = await recordHash(FIXTURE_EDITION);
const DOCUMENT_HASH = FIXTURE_EDITION.documentHash;
const HASH = 'A'.repeat(43);
const OTHER_HASH = `${'AQEB'.repeat(10)}AQE`;
const BINDING = { editionHash: EDITION_HASH, documentHash: DOCUMENT_HASH };

function recipe(paper: 'A4' | 'A3' = 'A4', fmt: 'mini8' | 'booklet' | 'reading' = 'mini8'): PrintRecipe {
  return {
    v: 1,
    kind: 'print-recipe',
    editionHash: EDITION_HASH,
    documentHash: DOCUMENT_HASH,
    paper,
    format: fmt,
    style: 'literary',
    bodyMilliPt: fmt === 'mini8' ? 9000 : 10000,
    lineHeightMillionths: 1400000,
    sheetInsetUm: 5000,
    panelMarginUm: { mini8: 4000, booklet: 8000, reading: 15000 }[fmt],
    showPageNumbers: true,
    showGuides: false,
    includeColophon: true,
    imagePlacements: [],
    acknowledgedWarnings: [],
  };
}
const proof = (paper = 'A4', fmt = 'mini8', pages = 8) => ({ v: 1, kind: 'print-proof-settings', paper, format: fmt, logicalPages: pages, sheetInsetUm: 5000, panelMarginUm: { mini8: 4000, booklet: 8000, reading: 15000 }[fmt as 'mini8'], showGuides: true });
const changed = <T extends object>(value: T, updates: Record<string, unknown>) => ({ ...structuredClone(value), ...updates });
const accepts = (value: unknown) => parseRecipe(value, BINDING);
const rejects = (value: unknown) => expect(() => parseRecipe(value, BINDING)).toThrow(PrintError);

describe('recipe boundary (PC-003 to PC-031)', () => {
  test('the fixture hashes are the reference report inputs', () => {
    expect(OTHER_HASH).toBe(Buffer.from(new Uint8Array(32).fill(1)).toString('base64url'));
    expect(HASH).toBe(Buffer.from(new Uint8Array(32)).toString('base64url'));
  });
  for (const paper of ['A4', 'A3'] as const) {
    for (const fmt of ['mini8', 'booklet', 'reading'] as const) {
      test(`${paper} ${fmt} recipe is accepted and valid against the schema`, () => {
        expect(accepts(recipe(paper, fmt))).toEqual(recipe(paper, fmt));
        expect(schemaErrors('print', 'PrintRecipe', recipe(paper, fmt))).toBeNull();
      });
    }
  }
  const value = recipe();
  const placement = { occurrenceId: 0, assetHash: HASH, fit: 'cover', focalXMillionths: 500000, focalYMillionths: 500000, zoomMillionths: 4000000 };
  test.each([
    ['unknown publisher/signature claims', changed(value, { signature: 'AA' })],
    ['arbitrary stylesheet', changed(value, { css: 'body{}' })],
    ['font URLs', changed(value, { fontUrl: 'https://example.invalid/font.woff2' })],
    ['unknown format', changed(value, { format: 'poster' })],
    ['unsupported paper', changed(value, { paper: 'Letter' })],
    ['boolean font size', changed(value, { bodyMilliPt: true })],
    ['mini8 body below 9 pt', changed(value, { bodyMilliPt: 8999 })],
    ['booklet body below 10 pt', changed(recipe('A4', 'booklet'), { bodyMilliPt: 9999 })],
    ['reading body below 10 pt', changed(recipe('A4', 'reading'), { bodyMilliPt: 9999 })],
    ['line height below 1.2', changed(value, { lineHeightMillionths: 1199999 })],
    ['a different edition binding', changed(value, { editionHash: OTHER_HASH })],
    ['a different document binding', changed(value, { documentHash: OTHER_HASH })],
    ['zoom above four times', changed(value, { imagePlacements: [{ ...placement, zoomMillionths: 4000001 }] })],
    ['focal coordinate beyond the source', changed(value, { imagePlacements: [{ ...placement, focalXMillionths: 1000001 }] })],
    ['duplicate image occurrence controls', changed(value, { imagePlacements: [placement, placement] })],
    ['duplicate acknowledgments', changed(value, { acknowledgedWarnings: [HASH, HASH] })],
    ['a short acknowledgment token', changed(value, { acknowledgedWarnings: ['low-ppi:0'] })],
  ])('rejects %s', (_, bad) => rejects(bad));

  test('rejects floating-point geometry in the file text (PC-014)', () => {
    const text = JSON.stringify(value).replace('"sheetInsetUm":5000', '"sheetInsetUm":5000.0');
    expect(() => parseRecipeText(text, BINDING)).toThrow(PrintError);
  });
  test('a different binding is SOURCE_MISMATCH', () => {
    try {
      accepts(changed(value, { editionHash: OTHER_HASH }));
      throw new Error('accepted');
    } catch (e) {
      expect((e as PrintError).diagnosticCode).toBe('SOURCE_MISMATCH');
    }
  });
  test('accepts four-times zoom (PC-022)', () => expect(accepts(changed(value, { imagePlacements: [placement] })).imagePlacements).toHaveLength(1));
  test('recipe digest equals the reference report (PC-029)', async () => {
    expect(await recipeDigest(value)).toBe(REPORT.recipeDigest);
  });
  test('changing a crop changes the recipe commitment (PC-030)', async () => {
    expect(await recipeDigest(accepts(changed(value, { imagePlacements: [placement] })))).not.toBe(REPORT.recipeDigest);
  });
  test('recipe file round trip preserves canonical content (PC-031)', () => {
    expect(parseRecipeText(JSON.stringify(value), BINDING)).toEqual(value);
  });
  test('the 64 KiB bound applies to the file text', () => {
    expect(() => parseRecipeText(' '.repeat(PRINT_POLICY.recipeBytes + 1))).toThrow(PrintError);
  });
});

describe('proof settings (PC-032 to PC-036)', () => {
  test('accepts every legal page count and matches the schema', () => {
    for (const [fmt, pages] of [['mini8', 8], ['booklet', 4], ['booklet', 32], ['reading', 1], ['reading', 64]] as const) {
      expect(parseProofSettings(proof('A3', fmt, pages)).logicalPages).toBe(pages);
      expect(schemaErrors('print', 'ProofSettings', proof('A3', fmt, pages))).toBeNull();
    }
  });
  test.each([
    ['publication identity', changed(proof(), { editionHash: EDITION_HASH })],
    ['a 7-page mini', proof('A4', 'mini8', 7)],
    ['a 6-page booklet', proof('A4', 'booklet', 6)],
    ['a 36-page booklet', proof('A4', 'booklet', 36)],
    ['a 65-page reading proof', proof('A4', 'reading', 65)],
  ])('rejects %s', (_, bad) => {
    expect(() => parseProofSettings(bad)).toThrow(PrintError);
    expect(schemaErrors('print', 'ProofSettings', bad)).not.toBeNull();
  });
});

describe('warning identifiers (PC-084 to PC-092)', () => {
  const paint: Rect = { xUm: 1000, yUm: 26000, widthUm: 100000, heightUm: 50000 };
  const id = (r: PrintRecipe, geometry: Rect) =>
    warningDigest({
      sourceHash: r.editionHash,
      recipeProjection: warningProjection(r),
      diagnosticCode: 'LOW_IMAGE_PPI',
      sourceOccurrence: 0,
      affectedGeometry: geometry,
      fontBundleDigest: HASH,
      engineVersion: 'fixture-integer-layout/1',
      styleVersion: 'fixture-styles/1',
    });
  const value = recipe();
  test('acknowledging keeps the ID and changes only the recipe digest', async () => {
    const warning = await id(value, paint);
    const acknowledged = accepts(changed(value, { acknowledgedWarnings: [warning] }));
    expect(await id(acknowledged, paint)).toBe(warning);
    expect(await recipeDigest(acknowledged)).not.toBe(await recipeDigest(value));
  });
  test('printed size, crop settings and source edition all change the ID', async () => {
    const warning = await id(value, paint);
    expect(await id(value, { ...paint, widthUm: 99999 })).not.toBe(warning);
    expect(await id(changed(value, { imagePlacements: [{ occurrenceId: 0, assetHash: HASH, fit: 'cover', focalXMillionths: 500000, focalYMillionths: 500000, zoomMillionths: 4000000 }] }) as PrintRecipe, paint)).not.toBe(warning);
    expect(await id(changed(value, { editionHash: OTHER_HASH }) as PrintRecipe, paint)).not.toBe(warning);
  });
  test('the warning context matches its schema and rejects a layout digest', () => {
    const context = { sourceHash: value.editionHash, recipeProjection: warningProjection(value), diagnosticCode: 'LOW_IMAGE_PPI', sourceOccurrence: 0, affectedGeometry: paint, fontBundleDigest: HASH, engineVersion: 'e/1', styleVersion: 's/1' };
    expect(schemaErrors('print', 'WarningContext', context)).toBeNull();
    expect(schemaErrors('print', 'WarningContext', { ...context, layoutDigest: HASH })).not.toBeNull();
  });
});

describe('frozen fixture plan (PC-093 to PC-105)', () => {
  const glyphRun = () => ({
    kind: 'glyphRun' as const,
    purpose: 'content' as const,
    sourceRange: { nodeIndex: 0, startUtf16: 0, endUtf16: 1 },
    text: 'A',
    fontDigest: HASH,
    faceIndex: 0,
    fontSizeMilliPt: 9000,
    direction: 'ltr' as const,
    color: '#000000',
    glyphs: [{ glyphId: 36, xUm: 5000, yUm: 9000, advanceUm: 2000, clusterStartUtf16: 0, clusterEndUtf16: 1 }],
  });
  const plan = async (): Promise<PrintPlan> => ({
    v: 1,
    kind: 'print-plan',
    jobKind: 'edition',
    documentHash: DOCUMENT_HASH,
    recipeDigest: await recipeDigest(recipe()),
    fontBundleDigest: HASH,
    engineVersion: 'fixture-integer-layout/1',
    styleVersion: 'fixture-styles/1',
    paper: 'A4',
    format: 'mini8',
    fonts: [{ fontId: 'fixture-font', digest: HASH, faceIndex: 0 }],
    pages: Array.from({ length: 8 }, (_, i) => ({
      pageNumber: i + 1,
      widthUm: 74250,
      heightUm: 105000,
      contentBox: { xUm: 5000, yUm: 5000, widthUm: 64250, heightUm: 95000 },
      blank: i !== 0,
      commands: i === 0 ? [glyphRun()] : [],
    })),
    sheetSides: impose('A4', 'mini8', 8),
    coverage: { textNodes: 1, sourceUtf16Units: 1, coveredUtf16Units: 1, imageOccurrences: 0, coveredImageOccurrences: 0, sourceRanges: [{ nodeIndex: 0, startUtf16: 0, endUtf16: 1 }], imageOccurrenceIds: [] },
  });
  test('our imposition and canonical digest reproduce the reference layout digest', async () => {
    const frozen = await plan();
    expect(schemaErrors('print', 'PrintPlan', frozen)).toBeNull();
    expect(await layoutDigest(frozen)).toBe(REPORT.fixtureLayoutDigest);
    expect(await layoutDigest(structuredClone(frozen))).toBe(REPORT.fixtureLayoutDigest);
    expect(await layoutDigest({ ...frozen, fontBundleDigest: OTHER_HASH })).not.toBe(REPORT.fixtureLayoutDigest);
    expect(await layoutDigest({ ...frozen, engineVersion: 'fixture-integer-layout/2' })).not.toBe(REPORT.fixtureLayoutDigest);
  });
  test('the schema rejects job IDs, timings and markup commands in a plan', async () => {
    const frozen = await plan();
    expect(schemaErrors('print', 'PrintPlan', { ...frozen, printJobId: '12345678-1234-4234-8234-123456789abc' })).not.toBeNull();
    expect(schemaErrors('print', 'PrintPlan', { ...frozen, elapsedMs: 10 })).not.toBeNull();
    expect(schemaErrors('print', 'PrintPlan', { ...frozen, pages: [{ ...frozen.pages[0], commands: [{ kind: 'html', html: '<script>1</script>' }] }, ...frozen.pages.slice(1)] })).not.toBeNull();
  });
  test('the reference report recorded every check as passed', () => {
    expect(REPORT.status).toBe('passed');
    expect(REPORT.checks).toBe(158);
  });
});

describe('physical view (PC-113 to PC-119)', () => {
  test('reading output requires a reading-format job', () => {
    for (const fmt of ['mini8', 'booklet'] as const) {
      expect(() => requirePhysicalView(fmt, 'imposed')).not.toThrow();
      try {
        requirePhysicalView(fmt, 'reading');
        throw new Error('accepted');
      } catch (e) {
        const record = (e as PrintError).record;
        expect(record).toEqual({ code: 'INVALID_ARGUMENT', message: 'Prepare and preview a reading-format job.', retryable: false, fieldPath: 'view', diagnosticCode: 'READING_FORMAT_REQUIRED', resolution: 'prepare-reading-format', limitDetails: null });
        expect(schemaErrors('api', 'Error', record)).toBeNull();
      }
    }
    expect(() => requirePhysicalView('reading', 'reading')).not.toThrow();
  });
});

test('document fixture hash is the edition document hash', async () => {
  expect(await recordHash(FIXTURE_DOCUMENT)).toBe(DOCUMENT_HASH);
});
