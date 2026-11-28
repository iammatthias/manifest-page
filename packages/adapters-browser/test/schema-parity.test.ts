import { describe, expect, test } from 'bun:test';
import localSchema from '../../../spec/schemas/local-data.schema.json';
import protocolSchema from '../../../spec/schemas/protocol.schema.json';
import protocol2Schema from '../../../factory/protocol-v2/protocol-v2.schema.json';
import * as shapes from '../src/storage/local-data';
import type { Descriptor } from '../src/storage/shape';

type Node = Record<string, unknown>;
type Doc = { $defs: Record<string, Node> };
const PROTOCOL = 'https://manifest.page/schemas/v1/protocol.schema.json';
const PROTOCOL2 = 'https://manifest.page/schemas/v2/protocol.schema.json';

function resolve(node: Node, doc: Doc): [Node, Doc] {
  const ref = node.$ref;
  if (typeof ref !== 'string') return [node, doc];
  const [base, pointer] = ref.split('#');
  const target = (base === PROTOCOL ? protocolSchema : base === PROTOCOL2 ? protocol2Schema : base === '' ? doc : null) as Doc | null;
  if (!target || !pointer?.startsWith('/$defs/')) throw new Error(`unresolved ${ref}`);
  return resolve(target.$defs[pointer.slice(7)]!, target);
}

/** Lists every place a shape descriptor and its JSON Schema node disagree. */
function compare(shape: Descriptor, raw: Node, rawDoc: Doc, path: string, out: string[]) {
  const [node, doc] = resolve(raw, rawDoc);
  const differ = (what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}: ${what} shape=${JSON.stringify(a)} schema=${JSON.stringify(b)}`);
  };
  switch (shape.type) {
    case 'protocol-object':
      return; // Owned by @manifest/protocol; envelope check only.
    case 'nullable': {
      const options = (node.anyOf as Node[] | undefined) ?? [];
      const other = options.find((option) => option.type !== 'null');
      if (options.length !== 2 || !other) return void out.push(`${path}: expected anyOf [x, null]`);
      return compare(shape.inner, other, doc, path, out);
    }
    case 'object': {
      const properties = (node.properties ?? {}) as Record<string, Node>;
      differ('properties', Object.keys(shape.properties).sort(), Object.keys(properties).sort());
      differ('required', [...shape.required].sort(), [...((node.required as string[]) ?? [])].sort());
      differ('additionalProperties', false, node.additionalProperties);
      for (const [key, inner] of Object.entries(shape.properties)) {
        if (properties[key]) compare(inner, properties[key], doc, `${path}.${key}`, out);
      }
      return;
    }
    case 'array':
      differ('minItems', shape.minItems, node.minItems);
      differ('maxItems', shape.maxItems, node.maxItems);
      return compare(shape.items, node.items as Node, doc, `${path}[]`, out);
    case 'string':
      differ('type', 'string', node.type);
      differ('pattern', shape.pattern, node.pattern);
      if (node.minLength !== undefined || shape.minLength) differ('minLength', shape.minLength ?? 0, node.minLength ?? 0);
      differ('maxLength', shape.maxLength, node.maxLength);
      return;
    case 'integer':
      differ('type', 'integer', node.type);
      differ('range', [shape.minimum, shape.maximum], [node.minimum, node.maximum]);
      return;
    case 'boolean':
      return differ('type', 'boolean', node.type);
    case 'enum':
      return differ('enum', shape.values, node.enum);
    case 'const':
      return differ('const', shape.value, node.const);
    case 'union': {
      const options = (node.anyOf as Node[] | undefined) ?? [];
      if (options.length !== shape.options.length) return void out.push(`${path}: expected anyOf of ${shape.options.length}`);
      shape.options.forEach((option, i) => compare(option, options[i]!, doc, `${path}|${i}`, out));
      return;
    }
  }
}

const local = localSchema as unknown as Doc;

/**
 * Differences the owner approved in factory/amendments.md, as the comparison reports them. Each
 * must still appear, so the list fails once the schema catches up.
 */
const AMENDED: Record<string, string[]> = {
  // A draft exists before any publication (2026-11-21, nullable-draft-publication in packages/core/test/schema.ts).
  Draft: ['Draft.publicationId: expected anyOf [x, null]'],
  // Protocol version 2 (factory/protocol-v2/DESIGN.md MP2-153): the local, unsigned expiry setting.
  LocalPublication: [
    'LocalPublication: properties shape=["branding","description","expiry","frozenPublicationHash","head","publicationId","rssEnabled","seed","settingsRevision","title"] schema=["branding","description","frozenPublicationHash","head","publicationId","rssEnabled","seed","settingsRevision","title"]',
    // The widened branding catalog (DESIGN.md section 28): checked against the version 2 Branding below.
    'LocalPublication.branding.palette: expected anyOf of 2',
    'LocalPublication.branding.typeface: enum shape=["serif","sans","mono","display","book","gazette"] schema=["serif","sans","mono"]',
    'LocalPublication.branding.layout: enum shape=["column","folio","broadsheet","margin","cover","chapbook","card","letter"] schema=["column","folio"]',
  ],
};
const pairs: [string, Descriptor][] = [
  ['Preferences', shapes.preferences.describe],
  ['ProjectMetadata', shapes.projectMetadata.describe],
  ['CollectionMetadata', shapes.collectionMetadata.describe],
  ['CredentialLabel', shapes.credentialLabel.describe],
  ['LocalPublisher', shapes.localPublisher.describe],
  ['LocalPublication', shapes.localPublication.describe],
  ['Draft', shapes.draft.describe],
  ['HashedRecord', shapes.hashedRecord.describe],
  ['StoredSnapshot', shapes.storedSnapshot.describe],
  ['Receipt', shapes.receipt.describe],
  ['CollectionItem', shapes.collectionItem.describe],
];

describe('stored shapes match spec/schemas/local-data.schema.json', () => {
  for (const [name, describe] of pairs) {
    test(name, () => {
      const out: string[] = [];
      compare(describe, local.$defs[name]!, local, name, out);
      expect(out).toEqual(AMENDED[name] ?? []);
    });
  }

  test('protocol shapes match protocol.schema.json', () => {
    const protocol = protocolSchema as unknown as Doc;
    const out: string[] = [];
    compare(shapes.publisherRecord.describe, protocol.$defs.Publisher!, protocol, 'Publisher', out);
    compare(shapes.authorityCertificate.describe, protocol.$defs.AuthorityCertificate!, protocol, 'AuthorityCertificate', out);
    compare(shapes.webAuthnProof.describe, protocol.$defs.WebAuthnProof!, protocol, 'WebAuthnProof', out);
    expect(out).toEqual([]);
  });

  test('branding matches the version 2 Branding exactly', () => {
    const out: string[] = [];
    const doc = protocol2Schema as unknown as Doc;
    compare(shapes.branding.describe, doc.$defs.Branding!, doc, 'Branding', out);
    expect(out).toEqual([]);
  });

  test('the version 2 head matches protocol-v2.schema.json (DESIGN 29.6, 29.7)', () => {
    const out: string[] = [];
    const doc = protocol2Schema as unknown as Doc;
    compare(shapes.head2.describe, doc.$defs.Head!, doc, 'Head', out);
    expect(out).toEqual([]);
  });

  test("the spec's branding values are the first values of the amended catalog, unchanged", () => {
    const spec = (protocolSchema as unknown as Doc).$defs.Branding!.properties as Record<string, { enum?: string[]; pattern?: string }>;
    const wide = (shapes.branding.describe as { properties: Record<string, Descriptor> }).properties;
    const values = (d: Descriptor | undefined) => (d?.type === 'enum' ? d.values : []);
    const palette = wide['palette'] as Extract<Descriptor, { type: 'union' }>;
    expect(values(palette.options[0]).slice(0, spec['palette']!.enum!.length)).toEqual(spec['palette']!.enum!);
    expect(values(wide['typeface']).slice(0, spec['typeface']!.enum!.length)).toEqual(spec['typeface']!.enum!);
    expect(values(wide['layout']).slice(0, spec['layout']!.enum!.length)).toEqual(spec['layout']!.enum!);
    expect(palette.options[1]).toEqual({ type: 'string', pattern: spec['accent']!.pattern! });
  });

  test('a stored branding takes a ground colour and the new names, and refuses what is outside the catalog', () => {
    const base = { version: 1, palette: '#F8EEEB', typeface: 'gazette', layout: 'chapbook', accent: '#B53F39', publisherMark: true };
    expect(shapes.branding.parse(base)).toEqual(base as never);
    for (const bad of [{ palette: '#f8eeeb' }, { layout: 'slim' }, { layout: 'plate' }, { ground: '#F8EEEB' }]) expect(() => shapes.branding.parse({ ...base, ...bad })).toThrow();
  });

  test('the comparison catches a drifted bound', () => {
    const out: string[] = [];
    const drifted = { ...shapes.draft.describe, properties: { ...(shapes.draft.describe as { properties: object }).properties, title: { type: 'string', minLength: 0, maxLength: 200 } } } as Descriptor;
    compare(drifted, local.$defs.Draft!, local, 'Draft', out);
    expect(out).toEqual(['Draft.publicationId: expected anyOf [x, null]', 'Draft.title: maxLength shape=200 schema=160']);
  });
});
