/** JSON Schema 2020-12 validation against the spec's own schema files, with cross-schema refs resolved. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { SPEC } from './fixtures';

const ajv = new Ajv2020({ strict: false, allErrors: false, validateFormats: false });
for (const file of readdirSync(join(SPEC, 'schemas')).filter((f) => f.endsWith('.schema.json'))) {
  ajv.addSchema(JSON.parse(readFileSync(join(SPEC, 'schemas', file), 'utf8')));
}

const BASE = 'https://manifest.page/schemas/v1/';

export function schemaErrors(schema: 'print' | 'print-export' | 'api' | 'protocol', definition: string, value: unknown): string | null {
  const validate = ajv.getSchema(`${BASE}${schema}.schema.json#/$defs/${definition}`);
  if (!validate) throw new Error(`no schema ${schema}#${definition}`);
  return validate(value) ? null : ajv.errorsText(validate.errors);
}
