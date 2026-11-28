/**
 * The JSON Schemas, read as text when the Worker is built, so the served bytes equal the files:
 * spec/schemas at /schemas/v1/, and the operation and record overlay of the current format
 * (factory/protocol-v2) at /schemas/v2/, where its `$id`s point.
 */
const files = import.meta.glob<string>('../../../../spec/schemas/*.json', { query: '?raw', import: 'default', eager: true });

export const SCHEMAS: ReadonlyMap<string, string> = new Map(
  Object.entries(files).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text]),
);

export const SCHEMA_PATH = '/schemas/v1/';

const overlay = import.meta.glob<string>(['../../../../factory/protocol-v2/api.schema.json', '../../../../factory/protocol-v2/protocol-v2.schema.json'], { query: '?raw', import: 'default', eager: true });

/** The overlay by its served name: protocol-v2.schema.json is served as protocol.schema.json, its `$id`. */
export const SCHEMAS2: ReadonlyMap<string, string> = new Map(
  Object.entries(overlay).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1).replace('protocol-v2.', 'protocol.'), text]),
);

export const SCHEMA_PATH2 = '/schemas/v2/';
