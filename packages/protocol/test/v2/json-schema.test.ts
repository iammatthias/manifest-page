// factory/protocol-v2/protocol-v2.schema.json: every link, head and record in the vectors validates,
// and its array bounds are LIMITS2's. SOFTWARE-KEY FIXTURES throughout.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { LIMITS } from '../../src/limits';
import { EXPIRY_CHOICES } from '../../src/v2/expiry';
import { LIMITS2 } from '../../src/v2/limits';
import { parseLink, type Link } from '../../src/v2/link';
import { parseDraftShare } from '../../src/schema';
import { loadVectors } from './vectors';

// ajv is a dependency of @manifest/core, not of this package, so it is resolved through core's install.
const ROOT = join(import.meta.dir, '../../../..');
const require = createRequire(join(ROOT, 'packages/core/package.json'));
const Ajv2020 = require('ajv/dist/2020').default as new (options: object) => {
  addSchema(schema: object): void;
  getSchema(ref: string): ((value: unknown) => boolean) & { errors?: unknown };
  errorsText(errors: unknown): string;
};

const V1 = 'https://manifest.page/schemas/v1/protocol.schema.json';
const V2 = 'https://manifest.page/schemas/v2/protocol.schema.json';
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const schema = read(join(ROOT, 'factory/protocol-v2/protocol-v2.schema.json'));

const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
for (const file of readdirSync(join(ROOT, 'spec/schemas')).filter((f) => f.endsWith('.schema.json'))) ajv.addSchema(read(join(ROOT, 'spec/schemas', file)));
ajv.addSchema(schema);

/** The schema errors of a value against a definition, or null when it conforms. */
function errors(ref: string, value: unknown): string | null {
  const validate = ajv.getSchema(ref);
  if (!validate) throw new Error(`no schema ${ref}`);
  return validate(value) ? null : ajv.errorsText(validate.errors);
}
const link = (value: unknown) => errors(V2, value);
const def = (name: string, base = V2) => `${base}#/$defs/${name}`;

type Vector = { expect: string; why?: string; link: Link; newer?: Link };

const LINK_FILES = ['link.json', 'merges.json', 'client-data.json', 'pack.json'];
// Each file in vectors/ is checked here or named with the reason it is not.
const CHECKED = [...LINK_FILES, 'head-key.json', 'expiry.json', 'head.json', 'claim.json', 'records.json', 'consistency.json', 'inclusion.json', 'trees.json'];
const NOT_SCHEMA = {
  'pages.json': 'withdrawn Page records (MP2-016), which have no definition',
  'transport.json': 'URLs and pack bytes, decoded by wire.test.ts; its valid link is link.json vectors[0]',
  'value8.json': 'passkey values of format 8, bytes with no JSON form, decoded by value8.test.ts (its "base" vectors are what value.json held)',
};

test('every vector file is checked against the schema or named as not checked', () => {
  const files = readdirSync(join(ROOT, 'factory/protocol-v2/vectors')).filter((f) => f.endsWith('.json'));
  expect(files.sort()).toEqual([...CHECKED, ...Object.keys(NOT_SCHEMA)].sort());
});

describe('every link in the vectors conforms', () => {
  // The vectors that carry a sidecar member, the kind publication-link or a version 1 PublicationRecord (DESIGN 29.10) are the places the schema refuses a link.
  const withdrawn = (why: string | undefined) => /sidecar member|publication-link|an author head beside the head|a version 1 PublicationRecord/.test(why ?? '');
  for (const file of LINK_FILES) {
    const { vectors } = loadVectors<{ vectors: Vector[] }>(file);
    test(`${file}: ${vectors.length} links, valid and invalid`, () => {
      // Every other refusal these vectors expect happens after step 3 (closure, proofs, content), so each such link is schema-valid.
      for (const vector of vectors) {
        const value = vector.link ?? vector.newer;
        if (withdrawn(vector.why)) expect([vector.why, link(value)]).not.toEqual([vector.why, null]);
        else expect([vector.why ?? vector.expect, link(value)]).toEqual([vector.why ?? vector.expect, null]);
      }
    });
  }

  test('head-key.json: a link conforms exactly when step 3 does not refuse it', () => {
    // Every SCHEMA_INVALID in this file is a rule the schema states: an approval at every epoch after 0.
    // Every other refusal is later.
    const { vectors } = loadVectors<{ vectors: Array<{ name: string; expect: string; link: unknown }> }>('head-key.json');
    for (const vector of vectors) expect([vector.name, link(vector.link) === null]).toEqual([vector.name, vector.expect !== 'SCHEMA_INVALID']);
  });

  test('reading 1: a link without its document is schema-valid; MP2-042 refuses it as MISSING_CONTENT', () => {
    const missing = loadVectors<{ vectors: Vector[] }>('link.json').vectors.find((v) => v.why === 'document missing')!;
    expect(missing.expect).toBe('MISSING_CONTENT');
    expect(missing.link.records.length).toBe(3);
    expect(link(missing.link)).toBeNull();
  });
});

describe('heads and records conform to their definitions', () => {
  test('head.json: the head, its proof, and the invalid variants, which fail only at step 5', () => {
    const vectors = loadVectors<{ head: unknown; authorization: unknown; invalid: Array<{ head?: unknown; authorization?: unknown }> }>('head.json');
    expect(errors(def('Head'), vectors.head)).toBeNull();
    expect(errors(def('WebAuthnProof2'), vectors.authorization)).toBeNull();
    for (const variant of vectors.invalid) {
      if (variant.head) expect(errors(def('Head'), variant.head)).toBeNull();
      if (variant.authorization) expect(errors(def('WebAuthnProof2'), variant.authorization)).toBeNull();
    }
  });

  test('claim.json: every claim and proof of the partial form, valid and refused, and no claim holds an identifier', () => {
    const vectors = loadVectors<{ head: unknown; claim: unknown; heads: Array<{ claim: unknown; proof: unknown }>; closes: Array<{ proof: unknown }> }>('claim.json');
    expect(errors(def('Head'), vectors.head)).toBeNull();
    expect(errors(def('HeadClaim'), vectors.claim)).toBeNull();
    for (const { claim, proof } of vectors.heads) {
      expect(errors(def('HeadClaim'), claim)).toBeNull();
      expect(errors(def('ClaimProof'), proof)).toBeNull();
    }
    for (const { proof } of vectors.closes) expect(errors(def('ClaimProof'), proof)).toBeNull();
    for (const member of ['publisherId', 'publicationId', 'credentialId']) expect(errors(def('HeadClaim'), { ...(vectors.claim as object), [member]: 'x' })).not.toBeNull();
    expect(errors(def('ClaimProof'), { ...(vectors.heads[0]!.proof as object), credentialId: 'AAAA' })).not.toBeNull();
  });

  test('records.json: each canonical record against its version 1 or version 2 definition', () => {
    const vectors = loadVectors<{ vectors: Array<{ name: string; canonical: string }> }>('records.json').vectors;
    const definitions: Record<string, string> = {
      'PublisherRecord (unchanged v1 shape)': def('Publisher', V1),
      'AuthorityCertificate body (unchanged v1 shape)': def('Authority', V1),
      'PublicationRecord v2': def('PublicationRecord2'),
      'EditionRecord (unchanged v1 shape), sequence 1': def('Edition', V1),
      'DocumentRecord (unchanged v1 shape)': def('Document', V1),
      'Head v2, size 9': def('Head'),
    };
    // The Page, Node and Frontier records are withdrawn (MP2-016 to MP2-018) and have no definition.
    const withdrawn = ['Page of editions 1..32', 'Node over leaves 0..63', 'Frontier of a size-9 tree'];
    expect(vectors.map((v) => v.name).sort()).toEqual([...Object.keys(definitions), ...withdrawn].sort());
    for (const vector of vectors) {
      if (withdrawn.includes(vector.name)) continue;
      expect([vector.name, errors(definitions[vector.name]!, JSON.parse(vector.canonical))]).toEqual([vector.name, null]);
    }
  });

  test('records.json branding and pack.json branding links: the version 2 Branding takes exactly what the parsers take', () => {
    const records = loadVectors<{ branding: Array<{ why: string; expect: string; canonical: string }> }>('records.json').branding;
    for (const vector of records) expect([vector.why, errors(def('PublicationRecord2'), JSON.parse(vector.canonical)) === null]).toEqual([vector.why, vector.expect === 'valid']);
    for (const vector of loadVectors<{ branding: Vector[] }>('pack.json').branding) expect([vector.why, link(vector.link)]).toEqual([vector.why, null]);
  });

  test('a ground colour and broadsheet: the parsers and the version 2 schema take it in a publication record, a link and a draft share', () => {
    const vector = loadVectors<{ branding: Vector[] }>('pack.json').branding.find((v) => v.why?.startsWith('a ground colour, broadsheet'))!;
    const publication = vector.link.records.find((r) => r.kind === 'publication')!;
    expect(publication.branding).toMatchObject({ palette: '#F8EEEB', layout: 'broadsheet' });
    expect(link(vector.link)).toBeNull();
    expect(() => parseLink(structuredClone(vector.link))).not.toThrow();
    const share = { v: 1, kind: 'draft', draft: true, createdAt: '2026-11-21T12:00:00.000Z', title: 'Notes', markdown: '# Notes', publication: { title: 'Zine', description: '', branding: publication.branding }, assets: [] };
    expect(parseDraftShare(structuredClone(share))).toEqual(share as never);
    expect(errors(def('DraftShare'), share)).toBeNull();
    // The specification's own draft schema keeps its narrow Branding; the version 2 schema is the one the parser agrees with.
    expect(errors('https://manifest.page/schemas/v1/draft.schema.json', share)).not.toBeNull();
    expect(errors(def('DraftShare'), { ...share, publication: { ...share.publication, branding: { ...publication.branding, layout: 'scroll' } } })).not.toBeNull();
  });

  test('a format 4 link and a hashed record admit no version 1 PublicationRecord (DESIGN 29.10)', () => {
    const vector = loadVectors<{ vectors: Vector[] }>('link.json').vectors.find((v) => v.why === 'a version 1 PublicationRecord in place of the version 2 one')!;
    expect(vector.expect).toBe('UNSUPPORTED_VERSION');
    expect(link(vector.link)).not.toBeNull();
    expect(() => parseLink(structuredClone(vector.link))).toThrow();
    const v1 = vector.link.records.find((r) => r.kind === 'publication')!;
    expect(errors(def('Publication', V1), v1)).toBeNull();
  });

  test("the spec's Branding values are the first values of the version 2 Branding, unchanged", () => {
    const spec = read(join(ROOT, 'spec/schemas/protocol.schema.json')).$defs.Branding;
    const wide = schema.$defs.Branding;
    expect(wide.required).toEqual(spec.required);
    expect(wide.additionalProperties).toBe(false);
    expect(wide.properties.palette.anyOf[0].enum.slice(0, spec.properties.palette.enum.length)).toEqual(spec.properties.palette.enum);
    expect(wide.properties.palette.anyOf[1]).toEqual(spec.properties.accent);
    for (const member of ['typeface', 'layout']) expect(wide.properties[member].enum.slice(0, spec.properties[member].enum.length)).toEqual(spec.properties[member].enum);
    for (const member of ['version', 'accent', 'publisherMark']) expect(wide.properties[member]).toEqual(spec.properties[member]);
  });

  test('consistency.json, inclusion.json and trees.json: proofs, paths and roots are within their definitions', () => {
    for (const vector of loadVectors<{ vectors: Array<{ proof: string[]; oldRoot: string; newRoot: string }> }>('consistency.json').vectors) {
      expect(errors(def('ConsistencyProof'), vector.proof)).toBeNull();
      expect(errors(def('Hash', V1), vector.oldRoot) ?? errors(def('Hash', V1), vector.newRoot)).toBeNull();
    }
    for (const vector of loadVectors<{ vectors: Array<{ siblings: string[]; root: string; leaf: string }> }>('inclusion.json').vectors) {
      expect(errors(`${V2}#/$defs/Link/properties/path`, vector.siblings)).toBeNull();
      expect(errors(def('Hash', V1), vector.root) ?? errors(def('Hash', V1), vector.leaf)).toBeNull();
    }
    const trees = loadVectors<{ vectors: Array<{ root: string }> }>('trees.json').vectors;
    for (const vector of trees) expect(errors(def('Hash', V1), vector.root)).toBeNull();
    expect(errors(def('ConsistencyProof'), Array(33).fill(trees[0]!.root))).not.toBeNull();
  });

  test('expiry.json: every link conforms except the ones step 3 refuses for a reason the schema states (null, not a Timestamp), and "not after createdAt", which no schema can state', () => {
    const { cases } = loadVectors<{ cases: Array<{ why: string; expect: string; link: Link }> }>('expiry.json');
    // The schema cannot compare two members, so a time before createdAt is schema-valid and refused at step 3.
    const schemaRefuses = new Set(['expiresAt null: never is the absence of the member', 'expiresAt not a Timestamp']);
    for (const c of cases) expect([c.why, link(c.link) === null]).toEqual([c.why, !schemaRefuses.has(c.why)]);
    expect(cases.some((c) => c.why === 'expiresAt equal to createdAt')).toBe(true);
  });

  test('expiry is one of four durations or absent; expiresAt is a Timestamp or absent', () => {
    const valid = loadVectors<{ vectors: Vector[] }>('link.json').vectors[0]!.link;
    const publication = valid.records.find((r) => r.kind === 'publication')!;
    for (const expiry of EXPIRY_CHOICES) expect(errors(def('PublicationRecord2'), { ...publication, expiry })).toBeNull();
    for (const expiry of [null, 0, 3600, '86400']) expect(errors(def('PublicationRecord2'), { ...publication, expiry })).not.toBeNull();
    const edition = valid.records.find((r) => r.kind === 'edition')!;
    expect(errors(def('EditionRecord2'), edition)).toBeNull();
    expect(errors(def('EditionRecord2'), { ...edition, expiresAt: '2027-01-01T00:00:00.000Z' })).toBeNull();
    for (const expiresAt of [null, 'soon', 5]) expect(errors(def('EditionRecord2'), { ...edition, expiresAt })).not.toBeNull();
    // Version 1's definition stays closed: an edition with expiresAt is not a version 1 record.
    expect(errors(def('Edition', V1), { ...edition, expiresAt: '2027-01-01T00:00:00.000Z' })).not.toBeNull();
  });

  test('the schema refuses what step 3 refuses: too many records, and previous set at revision 1', () => {
    const valid = loadVectors<{ vectors: Vector[] }>('link.json').vectors[0]!.link;
    const document = valid.records.find((r) => r.kind === 'document')!;
    expect(link({ ...valid, records: [...valid.records, ...Array(6).fill(document)] })).not.toBeNull();
    const publication = valid.records.find((r) => r.kind === 'publication')!;
    expect(errors(def('PublicationRecord2'), publication)).toBeNull();
    expect(errors(def('PublicationRecord2'), { ...publication, previous: valid.head.root })).not.toBeNull();
  });
});

describe('array and integer bounds equal LIMITS2', () => {
  const $defs = schema.$defs;
  // LIMITS2 members that are not schema bounds. fileDecodedBytes is pending in policy.json.
  const notInSchema = new Set(['fileDecodedBytes']);
  test('each bound', () => {
    const bounds: Record<string, number | undefined> = {
      headSize: $defs.Head.properties.size.maximum,
      pathHashes: $defs.Link.properties.path.maxItems,
      consistencyHashes: $defs.ConsistencyProof.maxItems,
      linkRecordsMinimum: $defs.Link.properties.records.minItems,
      linkRecordsMaximum: $defs.Link.properties.records.maxItems,
    };
    const limits: Record<string, number> = LIMITS2;
    expect(bounds).toEqual(Object.fromEntries(Object.keys(limits).filter((name) => !notInSchema.has(name)).map((name) => [name, limits[name]])));
    expect($defs.AuthorityChain.maxItems).toBe(LIMITS.authorityCertificates);
  });
});
