// The widened branding record (factory/protocol-v2/DESIGN.md section 28) through every validator
// outside the reader: the protocol parsers, the stored shape, the version 2 JSON Schema, a Studio
// publication made and backed up through core's API, and the link pack. Also the record's packed
// cost against today's default look. SOFTWARE-KEY FIXTURES (core's test world).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { canonicalize, GROUND_NAMES, LAYOUT_NAMES, TYPEFACE_NAMES, type Branding, type JsonValue } from '../../packages/protocol/src/index';
import { branding as parseBranding } from '../../packages/protocol/src/schema';
import { parsePublicationRecord2 } from '../../packages/protocol/src/v2/schema';
import { packJson, unpackJson } from '../../packages/protocol/src/v2/pack';
import { branding as storedBranding } from '../../packages/adapters-browser/src/storage/local-data';
import { gunzipBackup, parseBackupJson } from '../../packages/core/src/backup/format';
import { parseProjectBackup } from '../../packages/core/src/backup/parse';
import { backup } from '../../packages/core/test/custody-world';
import { publishNext2, v2World } from '../../packages/core/test/v2/support';

const ROOT = join(import.meta.dir, '../..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const Ajv2020 = createRequire(join(ROOT, 'packages/core/package.json'))('ajv/dist/2020').default;
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
for (const file of readdirSync(join(ROOT, 'spec/schemas')).filter((f) => f.endsWith('.schema.json'))) ajv.addSchema(read(`spec/schemas/${file}`));
ajv.addSchema(read('factory/protocol-v2/protocol-v2.schema.json'));
const schemaAccepts = (definition: string, value: unknown) => ajv.getSchema(`https://manifest.page/schemas/v2/protocol.schema.json#/$defs/${definition}`)!(value) as boolean;

const SPEC = read('spec/schemas/protocol.schema.json').$defs.Branding.properties;
const fresh = <T extends readonly string[]>(all: T, spec: string[]) => all.filter((v) => !spec.includes(v));
const NEW_GROUNDS = [...fresh(GROUND_NAMES, SPEC.palette.enum), '#F8EEEB'] as Branding['palette'][];
const NEW_TYPEFACES = fresh(TYPEFACE_NAMES, SPEC.typeface.enum) as Branding['typeface'][];
const NEW_LAYOUTS = fresh(LAYOUT_NAMES, SPEC.layout.enum) as Branding['layout'][];

/** Brandings that between them carry every value the amendment adds. */
const LOOKS: Branding[] = Array.from({ length: Math.max(NEW_GROUNDS.length, NEW_TYPEFACES.length, NEW_LAYOUTS.length) }, (_, i) => ({
  version: 1,
  palette: NEW_GROUNDS[i % NEW_GROUNDS.length]!,
  typeface: NEW_TYPEFACES[i % NEW_TYPEFACES.length]!,
  layout: NEW_LAYOUTS[i % NEW_LAYOUTS.length]!,
  accent: '#B53F39',
  publisherMark: i % 2 === 0,
}));

const HASH = 'gFz67QQWwEO8b2C9cgsOUmGBSAC8lnchfAuuJ1wjI2E';
const record = (look: Branding) => ({
  v: 2, kind: 'publication', publisherId: HASH, publicationId: 'ghnoZpYIiOIC8HaxN7ygHBBy9LO3tTSyvbsVnLGtncc', seed: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc',
  revision: 1, previous: null, title: 'Harbour Notes', description: 'Notes from the pier.', branding: look,
});

describe('a branding with every new value', () => {
  test('the looks between them carry each new ground, typeface and layout and a ground colour', () => {
    expect(new Set(LOOKS.map((l) => l.palette))).toEqual(new Set(NEW_GROUNDS));
    expect(new Set(LOOKS.map((l) => l.typeface))).toEqual(new Set(NEW_TYPEFACES));
    expect(new Set(LOOKS.map((l) => l.layout))).toEqual(new Set(NEW_LAYOUTS));
    expect(NEW_GROUNDS.length + NEW_TYPEFACES.length + NEW_LAYOUTS.length).toBe(7 + 1 + 3 + 6);
  });

  for (const look of LOOKS) {
    test(`${look.palette} ${look.typeface} ${look.layout}: every parser keeps it and the pack returns it`, async () => {
      expect(parseBranding(structuredClone(look), '/branding')).toEqual(look);
      expect(parsePublicationRecord2(record(structuredClone(look))).branding).toEqual(look);
      expect(storedBranding.parse(structuredClone(look))).toEqual(look);
      expect(schemaAccepts('Branding', look)).toBe(true);
      expect(schemaAccepts('PublicationRecord2', record(look))).toBe(true);
      const unpacked = JSON.parse(new TextDecoder().decode(await unpackJson(await packJson(record(look) as JsonValue))));
      expect(unpacked).toEqual(record(look));
      expect(canonicalize(unpacked)).toBe(canonicalize(record(look) as JsonValue));
    });
  }

  test('every parser and the schema refuse a lowercase colour, slim, plate and a seventh member', () => {
    const base = LOOKS[0]!;
    for (const bad of [{ ...base, palette: '#f8eeeb' }, { ...base, layout: 'slim' }, { ...base, layout: 'plate' }, { ...base, ground: '#F8EEEB' }]) {
      expect(() => parseBranding(bad, '/branding')).toThrow();
      expect(() => storedBranding.parse(bad)).toThrow();
      expect(schemaAccepts('Branding', bad)).toBe(false);
    }
  });

  test('Studio makes and publishes in each look through the version 2 API, and a backup keeps the settings and the signed records', async () => {
    const w = await v2World();
    const projectRevision = async () => (await w.data('publisher.read', { projectId: w.projectId })).projectRevision;
    for (const look of LOOKS) {
      // data2 checks each call and its result against factory/protocol-v2/api.schema.json.
      const { publication } = await w.data2('publication.create', { projectId: w.projectId, expectedRevision: await projectRevision(), publisherId: w.publisherId, title: `Notes ${look.palette}`, description: '', branding: look });
      expect(publication.branding).toEqual(look);
      await publishNext2(w, w.authenticator, publication.publicationId, 'One');
    }
    const file = await backup(w, w.projectId);
    const parsed = parseProjectBackup(parseBackupJson(await gunzipBackup(Buffer.from(file.bytes, 'base64url'))));
    const kept = (parsed.body.publications as Array<{ branding: Branding }>).map((p) => p.branding);
    expect(kept).toEqual(expect.arrayContaining(LOOKS));
    const signed = (parsed.body.records as Array<{ record: { v?: number; kind?: string; branding?: Branding } }>).filter((r) => r.record.v === 2 && r.record.kind === 'publication').map((r) => r.record.branding);
    expect(signed).toEqual(expect.arrayContaining(LOOKS));
  });
});

describe('the packed cost of a look', () => {
  const TODAY: Branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#B53F39', publisherMark: true };
  const size = async (look: Branding, title = 'Harbour Notes') => (await packJson({ ...record(look), title } as JsonValue)).length;

  test('over 20 records a ground colour costs about 5 bytes and the widest look about 16, with up to 3 bytes of noise', async () => {
    const ground: number[] = [];
    const widest: number[] = [];
    for (const title of ['Harbour Notes', 'Field Notes', 'A', 'The Valley Almanac of Small Things', 'Zine']) {
      for (const accent of ['#B53F39', '#8A3B12', '#0038FF', '#3D7A5C']) {
        const today = await size({ ...TODAY, accent }, title);
        ground.push((await size({ ...TODAY, accent, palette: '#F8EEEB' }, title)) - today);
        widest.push((await size({ ...TODAY, accent, palette: '#F8EEEB', layout: 'broadsheet', typeface: 'display' }, title)) - today);
      }
    }
    const span = (a: number[]) => `${Math.min(...a)} to ${Math.max(...a)}`;
    console.log(`branding pack cost over ${ground.length} records: ground colour +${span(ground)} B, ground colour + broadsheet + display +${span(widest)} B`);
    for (const d of ground) expect(Math.abs(d - 5)).toBeLessThanOrEqual(3);
    for (const d of widest) expect(Math.abs(d - 16)).toBeLessThanOrEqual(3);
  });
});
