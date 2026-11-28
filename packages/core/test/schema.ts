/**
 * Validates SDK calls and results against spec/schemas/api.schema.json (MP-API-016, MP-API-020,
 * MP-API-029), with the schemas it references registered for cross-file $refs. Requests and
 * results are checked against the spec as amended by factory/amendments.md: each amendment
 * deviation below patches the schema, and `specErrors` checks against the unpatched spec.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';

const SPEC = join(import.meta.dir, '../../../spec');
/** The version 2 overlay (Host.format 2): its entries replace the spec's by name. */
const V2 = join(import.meta.dir, '../../../factory/protocol-v2');
type SchemaDoc = { $id: string; $defs: Record<string, { properties: Record<string, unknown> }> };
const SCHEMA_FILES = [
  ...readdirSync(join(SPEC, 'schemas'))
    .filter((f) => f.endsWith('.schema.json'))
    .map((f) => join(SPEC, 'schemas', f)),
  join(V2, 'protocol-v2.schema.json'),
  join(V2, 'api.schema.json'),
];
const readSchemas = () => SCHEMA_FILES.map((file) => JSON.parse(readFileSync(file, 'utf8')) as SchemaDoc);

/** Which catalog a call is checked against: 1, spec/operations.json; 2, the version 2 overlay over it. */
export type Format = 1 | 2;

const API_SCHEMA = 'https://manifest.page/schemas/v1/api.schema.json';
const LOCAL_SCHEMA = 'https://manifest.page/schemas/v1/local-data.schema.json';
const PROTOCOL_SCHEMA = 'https://manifest.page/schemas/v1/protocol.schema.json';
const HASH = { $ref: 'https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash' };
const NULLABLE_HASH = { anyOf: [HASH, { type: 'null' }] };
const ANY_RECORD = { anyOf: [{ $ref: 'https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Record' }, { $ref: 'https://manifest.page/schemas/v2/protocol.schema.json#/$defs/AssetRecord2' }] };
const ANY_ASSET = { anyOf: [{ $ref: 'https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Asset' }, { $ref: 'https://manifest.page/schemas/v2/protocol.schema.json#/$defs/AssetRecord2' }] };

/** system.describe's limits with the 50-megapixel source image bound (amendments.md, 2026-11-22). */
const AMENDED_LIMITS = (() => {
  const api = readSchemas().find((doc) => doc.$id === API_SCHEMA)!;
  const limits = structuredClone(api.$defs['system_describe_Data']!.properties['limits']) as { properties: Record<string, unknown> };
  limits.properties['sourceImagePixels'] = { const: 50_000_000 };
  return limits;
})();

type Patch = { schema: string; def: string; property: string; value: unknown };

function validator(patches: readonly Patch[]) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  for (const doc of readSchemas()) {
    for (const patch of patches) if (patch.schema === doc.$id) doc.$defs[patch.def]!.properties[patch.property] = patch.value;
    ajv.addSchema(doc);
  }
  return ajv;
}

type CatalogEntry = { name: string; requestSchema: string; responseSchema: string };
const catalog = (file: string) => new Map<string, CatalogEntry>((JSON.parse(readFileSync(file, 'utf8')).operations as CatalogEntry[]).map((op) => [op.name, op]));
const CATALOG = catalog(join(SPEC, 'operations.json'));
const CATALOG2 = catalog(join(V2, 'operations.json'));
/** The version 2 overlay's entries, with their metadata, for test/registry.test.ts. */
export const OVERLAY2: ReadonlyMap<string, CatalogEntry & Record<string, unknown>> = CATALOG2;

function errorsOf(schemaUrl: string, value: unknown, ajv = amended): string | null {
  const validate = ajv.getSchema(schemaUrl);
  if (!validate) throw new Error(`no schema ${schemaUrl}`);
  return validate(value) ? null : ajv.errorsText(validate.errors, { separator: '; ' });
}

const entry = (operation: string, format: Format = 1) => {
  const found = (format === 2 ? CATALOG2.get(operation) : undefined) ?? CATALOG.get(operation);
  if (!found) throw new Error(`${operation} is not in spec/operations.json${format === 2 ? ' or the version 2 overlay' : ''}`);
  return found;
};

/** The schema errors of a call envelope, or null when it conforms. */
export const requestErrors = (operation: string, request: unknown, format: Format = 1) => errorsOf(entry(operation, format).requestSchema, request);

/**
 * The schema errors of a result envelope, or null. A failing oneOf reports the errors of the
 * branch the response chose, so the message names the offending field.
 */
export function responseErrors(operation: string, response: unknown, format: Format = 1): string | null {
  const url = entry(operation, format).responseSchema;
  if (errorsOf(url, response) === null) return null;
  const base = url.slice(0, url.indexOf('#'));
  const envelope = (typeof response === 'object' && response !== null ? response : {}) as { ok?: unknown; data?: unknown; error?: unknown };
  const ok = envelope.ok === true;
  const part = ok ? envelope.data : envelope.error;
  // Every overlay's failure envelope refers to the one Error definition, version 1's.
  const definition = ok ? `${base}#/$defs/${operation.replace('.', '_')}_Data` : `${API_SCHEMA}#/$defs/Error`;
  return `${ok ? 'data' : 'error'}: ${errorsOf(definition, part) ?? `envelope: ${errorsOf(url, response)}`}`;
}

const params = (request: unknown) => ((request as { params?: Record<string, unknown> }).params ?? {}) as Record<string, unknown>;
const data = (response: unknown) => {
  const envelope = response as { ok?: unknown; data?: { draft?: { publicationId?: unknown }; items?: { publicationId?: unknown }[] } };
  return envelope.ok === true ? envelope.data : undefined;
};

/**
 * Shapes core returns that the spec schema does not accept. An `amends` deviation is an
 * amendment the coordinator approved (factory/amendments.md): its patches are applied before
 * validating, so the amended shape is checked exactly. The others need an owner decision and are
 * not validated. The fixtures name the deviation each case shows, and the fixture test fails if
 * the spec schema starts accepting it.
 */
export const DEVIATIONS = {
  'blocked-preparation': {
    operation: 'edition.prepare',
    reason:
      'API.md promises violations from edition.prepare, but edition_prepare_Data is PreparationResult, which has no blocked state. Core returns { state: "blocked", preparationId: null, diagnostics }.',
    amends: null,
    matches: (_request: unknown, response: unknown) => {
      const envelope = response as { ok?: unknown; data?: { state?: unknown } };
      return envelope.ok === true && envelope.data?.state === 'blocked';
    },
  },
  'unechoable-request-id': {
    operation: null,
    reason:
      'A call whose requestId is not a UUIDv4 fails INVALID_ARGUMENT at /requestId, and the result echoes the bad requestId. Every Response schema requires a UUIDv4 requestId, so no conforming result exists for this call.',
    amends: null,
    matches: (_request: unknown, response: unknown) => {
      const requestId = (response as { requestId?: unknown }).requestId;
      return typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId);
    },
  },
  'nullable-draft-publication': {
    operation: null,
    reason:
      'A draft can exist before any publication (amendments.md, 2026-11-21). draft.create accepts publicationId null, and Draft and DraftSummary carry publicationId null until the draft is bound.',
    amends: [
      { schema: API_SCHEMA, def: 'draft_create_Params', property: 'publicationId', value: NULLABLE_HASH },
      { schema: API_SCHEMA, def: 'DraftSummary', property: 'publicationId', value: NULLABLE_HASH },
      { schema: LOCAL_SCHEMA, def: 'Draft', property: 'publicationId', value: NULLABLE_HASH },
    ],
    matches: (request: unknown, response: unknown) =>
      (params(request).publicationId === null && (request as { operation?: unknown }).operation === 'draft.create') ||
      data(response)?.draft?.publicationId === null ||
      (data(response)?.items ?? []).some((item) => item.publicationId === null),
  },
  'draft-write-publication': {
    operation: 'draft.write',
    reason:
      'draft.write accepts an optional publicationId that binds an unbound draft to a publication of the same project, or moves a draft to another one (amendments.md, 2026-11-21). It is a full hash, never null.',
    amends: [{ schema: API_SCHEMA, def: 'draft_write_Params', property: 'publicationId', value: HASH }],
    matches: (request: unknown) => Object.hasOwn(params(request), 'publicationId'),
  },
  'source-image-pixels': {
    operation: 'system.describe',
    reason: 'The source image pixel limit is 50 megapixels, not the spec 20 (amendments.md, 2026-11-22), so current phone photos are taken. system.describe reports the bound the optimizer enforces.',
    amends: [{ schema: API_SCHEMA, def: 'system_describe_Data', property: 'limits', value: AMENDED_LIMITS }],
    matches: (_request: unknown, response: unknown) =>
      (response as { ok?: unknown; data?: { limits?: { sourceImagePixels?: unknown } } }).data?.limits?.sourceImagePixels === 50_000_000,
  },
  'asset-version-2': {
    operation: null,
    reason: 'An asset may be an AssetRecord of version 2, which says how it is drawn and may stand for an external image (DESIGN.md section 25, amendments.md 2026-11-23). asset.attach takes one and asset.read returns it.',
    amends: [
      { schema: API_SCHEMA, def: 'asset_attach_Params', property: 'asset', value: ANY_ASSET },
      { schema: API_SCHEMA, def: 'asset_read_Data', property: 'asset', value: ANY_ASSET },
      { schema: PROTOCOL_SCHEMA, def: 'RecordEntry', property: 'record', value: ANY_RECORD },
      { schema: LOCAL_SCHEMA, def: 'HashedRecord', property: 'record', value: ANY_RECORD },
    ],
    // Any call that carries a version 2 asset, in its params or in records it returns.
    matches: (request: unknown, response: unknown) => /"treatment":\{"kind"/.test(JSON.stringify([request, response])),
  },
} as const;

export type DeviationId = keyof typeof DEVIATIONS;

const spec = validator([]);
const amended = validator(Object.values(DEVIATIONS).flatMap((deviation): readonly Patch[] => deviation.amends ?? []));

/** The declared deviation a call shows, if any. */
export function deviationOf(operation: string, request: unknown, response: unknown, format: Format = 1): DeviationId | null {
  for (const [id, deviation] of Object.entries(DEVIATIONS) as [DeviationId, (typeof DEVIATIONS)[DeviationId]][]) {
    // A version 2 definition of the operation replaces the spec shape the deviation is about.
    if (format === 2 && deviation.operation !== null && CATALOG2.has(deviation.operation)) continue;
    if ((deviation.operation === null || deviation.operation === operation) && deviation.matches(request, response)) return id;
  }
  return null;
}

/** Whether the deviation is an approved amendment, validated against the patched schema. */
export const isAmendment = (id: DeviationId) => DEVIATIONS[id].amends !== null;

/** The schema errors of a call and its result against the unamended spec, or null. */
export function specErrors(operation: string, request: unknown, response: unknown, format: Format = 1): string | null {
  const { requestSchema, responseSchema } = entry(operation, format);
  const problems = [errorsOf(requestSchema, request, spec), errorsOf(responseSchema, response, spec)].filter(Boolean);
  return problems.length > 0 ? problems.join('; ') : null;
}
