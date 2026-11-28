// The branding record's catalog (MP-CNT-006 as widened by factory/protocol-v2/DESIGN.md section 28),
// through the version 1 and version 2 publication parsers.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProtocolError } from '../src/errors';
import { GROUND_NAMES, LAYOUT_NAMES, TYPEFACE_NAMES, type Branding } from '../src/records';
import { branding } from '../src/schema';
import { parsePublicationRecord2 } from '../src/v2/schema';
import { loadVectors } from './v2/vectors';

const spec = JSON.parse(readFileSync(join(import.meta.dir, '../../../spec/schemas/protocol.schema.json'), 'utf8')).$defs.Branding.properties;
const base: Branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8A3B12', publisherMark: true };
const publication = () => JSON.parse(loadVectors<{ vectors: Array<{ name: string; canonical: string }> }>('records.json').vectors.find((v) => v.name === 'PublicationRecord v2')!.canonical);

const outcome = (value: unknown) => {
  try {
    branding(value, '/branding');
    return 'accepted';
  } catch (error) {
    if (error instanceof ProtocolError) return `${error.code} ${error.fieldPath}`;
    throw error;
  }
};

describe('branding', () => {
  test("the spec's values are the first values of the amended catalog, in the spec's order", () => {
    expect(GROUND_NAMES.slice(0, spec.palette.enum.length)).toEqual(spec.palette.enum);
    expect(TYPEFACE_NAMES.slice(0, spec.typeface.enum.length)).toEqual(spec.typeface.enum);
    expect(LAYOUT_NAMES.slice(0, spec.layout.enum.length)).toEqual(spec.layout.enum);
    expect(spec.accent.pattern).toBe('^#[0-9A-F]{6}$');
  });

  test('every catalog value and a ground colour are accepted', () => {
    for (const palette of [...GROUND_NAMES, '#F8EEEB', '#000000', '#FFFFFF']) expect(outcome({ ...base, palette })).toBe('accepted');
    for (const typeface of TYPEFACE_NAMES) expect(outcome({ ...base, typeface })).toBe('accepted');
    for (const layout of LAYOUT_NAMES) expect(outcome({ ...base, layout })).toBe('accepted');
  });

  test('a value outside the catalog is refused at its member', () => {
    for (const palette of ['#f8eeeb', '#F8EEE', '#F8EEEBB', 'F8EEEB', 'light', 'auto', '', 1]) expect(outcome({ ...base, palette })).toBe('SCHEMA_INVALID /branding/palette');
    for (const layout of ['slim', 'plate', 'Column']) expect(outcome({ ...base, layout })).toBe('SCHEMA_INVALID /branding/layout');
    expect(outcome({ ...base, typeface: 'fraunces' })).toBe('SCHEMA_INVALID /branding/typeface');
    expect(outcome({ ...base, accent: '#b53f39' })).toBe('SCHEMA_INVALID /branding/accent');
    expect(outcome({ ...base, version: 2 })).toBe('SCHEMA_INVALID /branding/version');
  });

  test('the record keeps exactly six members', () => {
    expect(outcome({ ...base, ground: '#F8EEEB' })).toBe('SCHEMA_INVALID /branding/ground');
    const { publisherMark: _, ...five } = base;
    expect(outcome(five)).toBe('SCHEMA_INVALID /branding/publisherMark');
  });

  test('a version 2 PublicationRecord takes the widened branding and refuses the same values', () => {
    const wide = { ...base, palette: '#F8EEEB', typeface: 'display', layout: 'broadsheet' };
    expect(parsePublicationRecord2({ ...publication(), branding: wide }).branding).toEqual(wide as Branding);
    expect(() => parsePublicationRecord2({ ...publication(), branding: { ...wide, layout: 'plate' } })).toThrow(expect.objectContaining({ code: 'SCHEMA_INVALID', fieldPath: '/branding/layout' }));
  });
});
