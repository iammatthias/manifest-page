/**
 * The operation reference at /docs/api, generated when the Worker is built from the operation
 * catalog (operations.ts), spec/schemas/api.schema.json overlaid by factory/protocol-v2/api.schema.json
 * for the operations that overlay replaces or adds, and the recorded calls in tests/api-fixtures. Its HTML and its Markdown come from the same blocks.
 */
import api from '../../../../spec/schemas/api.schema.json';
import api2 from '../../../../factory/protocol-v2/api.schema.json';
import { toHtml, toMarkdown, type Block, type Line } from './blocks';
import { builtCount, OPERATIONS, type CatalogEntry } from './operations';

type Schema = { [key: string]: unknown };
type Defs = Record<string, Schema>;
const DEFS = (api as { $defs: Defs }).$defs;
const DEFS2 = (api2 as unknown as { $defs: Defs }).$defs;
const SCHEMA_IDS: Record<string, Defs> = { 'https://manifest.page/schemas/v1/api.schema.json': DEFS, 'https://manifest.page/schemas/v2/api.schema.json': DEFS2 };

type FixtureCase = { name: string; expect: string; deviation: unknown; request: unknown; response: unknown };
type FixtureFile = { operation: string; cases: FixtureCase[] };
const fixtures = (files: Record<string, FixtureFile>) => Object.values(files).map((file) => [file.operation, file.cases] as const);
// An operation the overlay replaces is recorded again under v2/; that recording wins.
const FIXTURES = new Map([
  ...fixtures(import.meta.glob<FixtureFile>('../../../../tests/api-fixtures/*.json', { eager: true, import: 'default' })),
  ...fixtures(import.meta.glob<FixtureFile>('../../../../tests/api-fixtures/v2/*.json', { eager: true, import: 'default' })),
]);

const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
const HASH = '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$';
const MAX_SAFE = 9007199254740991;

const refName = (ref: string) => ref.slice(ref.lastIndexOf('/') + 1);
/** A reference to a definition in this schema (`defs`) or in either API schema by its $id. */
function internal(ref: string, defs: Defs): Schema | undefined {
  if (ref.startsWith('#/$defs/')) return defs[refName(ref)];
  const [id, pointer] = ref.split('#');
  return pointer?.startsWith('/$defs/') ? SCHEMA_IDS[id!]?.[refName(ref)] : undefined;
}

/** A field's type in words, with its limits. */
function describe(schema: Schema): { type: Line; limits: string } {
  if (typeof schema.$ref === 'string') {
    const name = refName(schema.$ref);
    if (name === 'Hash') return { type: 'hash', limits: '43 Base64url characters' };
    if (name === 'LocalId') return { type: 'UUIDv4', limits: 'lowercase' };
    return { type: { code: name }, limits: '' };
  }
  if ('const' in schema) return { type: { code: JSON.stringify(schema.const) }, limits: '' };
  if (Array.isArray(schema.enum)) return { type: (schema.enum as unknown[]).flatMap((v, i) => [...(i ? [' or '] : []), { code: JSON.stringify(v) }]), limits: '' };
  const union = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined;
  if (union) {
    const members = union.map(describe);
    return { type: members.flatMap((m, i) => [...(i ? [' or '] : []), ...(Array.isArray(m.type) ? m.type : [m.type])]) as Line, limits: members.map((m) => m.limits).filter(Boolean).join('; ') };
  }
  switch (schema.type) {
    case 'null':
      return { type: 'null', limits: '' };
    case 'boolean':
      return { type: 'boolean', limits: '' };
    case 'integer': {
      const min = schema.minimum as number | undefined;
      const max = schema.maximum as number | undefined;
      return { type: 'integer', limits: min !== undefined && max !== undefined ? (max === MAX_SAFE ? `${min} or more` : `${min} to ${max}`) : '' };
    }
    case 'string': {
      if (schema.pattern === UUID) return { type: 'UUIDv4', limits: 'lowercase' };
      if (schema.pattern === HASH) return { type: 'hash', limits: '43 Base64url characters' };
      const min = schema.minLength as number | undefined;
      const max = schema.maxLength as number | undefined;
      const length = max !== undefined ? `${min ?? 0} to ${max} characters` : '';
      return { type: 'string', limits: [length, schema.pattern ? `pattern ${schema.pattern as string}` : ''].filter(Boolean).join('; ') };
    }
    case 'array': {
      const items = describe((schema.items as Schema) ?? {});
      const typeParts = Array.isArray(items.type) ? items.type : [items.type];
      return { type: ['array of ', ...typeParts] as Line, limits: [schema.maxItems !== undefined ? `at most ${schema.maxItems as number} items` : '', items.limits].filter(Boolean).join('; ') };
    }
    case 'object':
      return { type: 'object', limits: '' };
    default:
      return { type: 'any JSON', limits: '' };
  }
}

/** One line per member of an object schema, following one internal reference. A list, so a phone shows all of it. */
function fields(schema: Schema | undefined, defs: Defs): { rows: Line[]; note: Line | null } {
  let resolved = schema;
  let viaName: string | null = null;
  if (resolved && typeof resolved.$ref === 'string' && internal(resolved.$ref, defs)) {
    viaName = refName(resolved.$ref);
    resolved = internal(resolved.$ref, defs);
  }
  if (!resolved) return { rows: [], note: null };
  const union = (resolved.oneOf ?? resolved.anyOf) as Schema[] | undefined;
  if (union) {
    const names = union.map((member) => describe(member).type);
    return { rows: [], note: ['One of: ', ...names.flatMap((n, i) => [...(i ? [', '] : []), ...(Array.isArray(n) ? n : [n])])] as Line };
  }
  const properties = (resolved.properties ?? {}) as Record<string, Schema>;
  const required = new Set((resolved.required as string[] | undefined) ?? []);
  const rows = Object.entries(properties).map(([name, property]): Line => {
    const { type, limits } = describe(property);
    return [{ code: name }, ': ', ...(Array.isArray(type) ? type : [type]), required.has(name) ? ', required' : ', optional', limits ? `. ${limits[0]!.toUpperCase()}${limits.slice(1)}` : ''] as Line;
  });
  return { rows, note: viaName ? ['Defined as ', { code: viaName }, ' in api.schema.json.'] : null };
}

/** Long Base64url values make examples unreadable; cut them and say so. */
function shorten(value: unknown): unknown {
  if (typeof value === 'string') return value.length > 72 ? `${value.slice(0, 48)}…(${value.length} characters)` : value;
  if (Array.isArray(value)) return value.length > 3 ? [...value.slice(0, 3).map(shorten), `…(${value.length - 3} more)`] : value.map(shorten);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v)]));
  return value;
}

const SURFACE_NAMES = { studio: 'Studio', reader: 'Publication page', cli: 'Command line' } as const;

function asks(entry: CatalogEntry): string {
  switch (entry.interactionRequirement) {
    case 'none':
      return 'Nothing. It runs when called.';
    case 'browser-activation':
      return 'A click or key press in the page. The browser requires one.';
    case 'signer-policy':
      return 'A signature. In Studio, a person selects Publish and answers the passkey prompt. With the manifest command, the key’s policy applies: a typed approval, or none under the unattended policy.';
  }
}

function builtLine(entry: CatalogEntry): string {
  const where = (Object.keys(SURFACE_NAMES) as (keyof typeof SURFACE_NAMES)[]).filter((s) => entry.built[s]).map((s) => SURFACE_NAMES[s]);
  return where.length ? where.join(', ') : 'Not built';
}

function section(entry: CatalogEntry): Block[] {
  const name = entry.name.replace('.', '_');
  const defs = `${name}_Params` in DEFS2 ? DEFS2 : DEFS;
  const params = fields(defs[`${name}_Params`], defs);
  const data = fields(defs[`${name}_Data`], defs);
  const example = FIXTURES.get(entry.name)?.find((c) => c.expect === 'conforming' && c.deviation === null);
  const blocks: Block[] = [
    { kind: 'heading', level: 3, text: entry.name, id: entry.name },
    { kind: 'paragraph', text: entry.summary },
    {
      kind: 'list',
      items: [
        ['Offered in: ', entry.surfaces.map((s) => SURFACE_NAMES[s]).join(', ')],
        ['Runs in this build: ', builtLine(entry)],
        ['Changes local data: ', entry.persistentMutation ? 'yes' : 'no'],
        ['Asks of a person: ', asks(entry)],
      ],
    },
  ];
  blocks.push({ kind: 'paragraph', text: { strong: 'Params' } });
  blocks.push(params.rows.length ? { kind: 'list', items: params.rows } : { kind: 'paragraph', text: 'None: pass an empty object.' });
  blocks.push({ kind: 'paragraph', text: { strong: 'Result data' } });
  if (data.rows.length) blocks.push({ kind: 'list', items: data.rows });
  if (data.note) blocks.push({ kind: 'paragraph', text: data.note });
  if (example) {
    blocks.push({ kind: 'paragraph', text: [{ strong: 'Example' }, `: ${example.name}. Recorded from this build with a synthetic test key. Long values are cut.`] });
    blocks.push({ kind: 'code', language: 'json', text: JSON.stringify(shorten(example.request), null, 2) });
    blocks.push({ kind: 'code', language: 'json', text: JSON.stringify(shorten(example.response), null, 2) });
  }
  return blocks;
}

const ERRORS: [string, string, string][] = [
  ['INVALID_ARGUMENT', 'The request or its params do not match the schema, or the place you called does not offer the operation', 'Fix the field named in fieldPath'],
  ['UNSUPPORTED_VERSION', 'The API, record or link version is not supported', 'Use a supported version'],
  ['INVALID_ENCODING', 'Malformed UTF-8, Base64url, gzip, JSON or canonical record', 'Get an intact copy'],
  ['SIZE_LIMIT', 'A size limit was exceeded; limitDetails has the numbers', 'Make it smaller, or publish as a file'],
  ['INVALID_PROOF', 'A hash, signature, membership or key history check failed', 'Reject it; get a valid copy'],
  ['UNSAFE_CONTENT', 'The content breaks the content policy', 'Correct the draft and publish a new issue'],
  ['MISSING_CONTENT', 'A record needed to show an issue is absent', 'Open a link or file that includes it'],
  ['INVALID_CURSOR', 'A cursor belongs to another query or revision', 'Start the listing again'],
  ['STALE_REVISION', 'A local object changed since you read it', 'Read it again, then retry'],
  ['STALE_PREPARATION', 'Something the preparation froze has changed', 'Prepare again'],
  ['REQUEST_CONFLICT', 'A requestId was reused for different work', 'Use a new requestId'],
  ['AUTHORITY_FORK', 'Two valid key histories are known', 'Choose one with project.selectBranch'],
  ['HISTORY_FORK', 'Two valid issues follow the same one', 'Choose one with project.selectBranch'],
  ['INTERACTION_REQUIRED', 'The operation needs a person: a click, or approval of a signature', 'Ask the person to do what resolution says'],
  ['PASSKEY_CANCELLED', 'The passkey prompt, or the signature approval, was cancelled or declined', 'Nothing was saved; try again'],
  ['PASSKEY_UNAVAILABLE', 'The passkey or key is not on this device', 'Use the device that holds it'],
  ['CANCELLED', 'Local work stopped before it saved anything', 'Retry when ready'],
  ['STORAGE_QUOTA', 'Storage is full', 'Back up your work and free space'],
  ['STORAGE_UNAVAILABLE', 'Storage cannot be used', 'Allow storage. For the command, run manifest init'],
  ['IMPORT_CONFLICT', 'An import needs a choice between versions', 'Review the preview and choose'],
  ['PROCESSING_LIMIT', 'Processing took too long', 'Use smaller input'],
  ['INTERNAL_ERROR', 'An unexpected fault in this build', 'Keep your data and report the code'],
];

function blocks(): Block[] {
  const domains = [...new Set(OPERATIONS.map((o) => o.domain))];
  const out: Block[] = [
    {
      kind: 'paragraph',
      text: [
        `There are ${OPERATIONS.length} operations, and this build runs ${builtCount}. Each runs on your device; none is an HTTP endpoint. In operation names, an edition is an issue. Each takes one request and returns one result, defined in `,
        { link: 'api.schema.json', href: '/schemas/v1/api.schema.json' },
        ' and ',
        { link: 'v2/api.schema.json', href: '/schemas/v2/api.schema.json' },
        '. The same list as data is ',
        { link: 'operations.json', href: '/docs/operations.json' },
        '. To call one, see ',
        { link: 'Operations', href: '/docs/sdk' },
        '.',
      ],
    },
    { kind: 'heading', level: 2, text: 'Index', id: 'index' },
    { kind: 'list', items: domains.map((domain) => [`${domain}: `, ...OPERATIONS.filter((o) => o.domain === domain).flatMap((o, i) => [...(i ? [', '] : []), { link: o.name, href: `#${o.name}` }])]) },
  ];
  for (const domain of domains) {
    out.push({ kind: 'heading', level: 2, text: domain, id: `domain-${domain}` });
    for (const entry of OPERATIONS.filter((o) => o.domain === domain)) out.push(...section(entry));
  }
  out.push({ kind: 'heading', level: 2, text: 'Errors', id: 'errors' });
  out.push({
    kind: 'paragraph',
    text: ['Every failure has ', { code: 'code' }, ', ', { code: 'message' }, ', ', { code: 'retryable' }, ', ', { code: 'fieldPath' }, ', ', { code: 'diagnosticCode' }, ' (the protocol code behind it), ', { code: 'resolution' }, ' and ', { code: 'limitDetails' }, '.'],
  });
  out.push({ kind: 'list', items: ERRORS.map(([code, meaning, fix]) => [{ code }, `: ${meaning}. ${fix}.`]) });
  return out;
}

const BLOCKS = blocks();
export const API_REFERENCE = { markdown: toMarkdown(BLOCKS), html: toHtml(BLOCKS) };

/** The operations list for /docs/sdk, from the same catalog: one line per operation, grouped by domain. */
export function operationsTable(): { markdown: string; html: string } {
  const domains = [...new Set(OPERATIONS.map((o) => o.domain))];
  const list = domains.flatMap((domain): Block[] => [
    { kind: 'heading', level: 3, text: domain, id: `operations-${domain}` },
    {
      kind: 'list',
      items: OPERATIONS.filter((o) => o.domain === domain).map((o) => [
        { link: o.name, href: `/docs/api#${o.name}` },
        `: offered in ${o.surfaces.map((s) => SURFACE_NAMES[s]).join(', ')}. ${builtLine(o) === 'Not built' ? 'Not built' : `Runs in: ${builtLine(o)}`}.`,
      ]),
    },
  ]);
  return { markdown: toMarkdown(list), html: toHtml(list) };
}
