import type { JsonValue } from '@manifest/protocol';

/**
 * A Shape is one definition that yields both a TypeScript type (via Infer) and the
 * validator used when reading from disk. `describe` mirrors the JSON Schema keywords so a
 * test can compare every shape with spec/schemas/local-data.schema.json.
 */
export type Descriptor =
  | { type: 'string'; pattern?: string; minLength?: number; maxLength?: number }
  | { type: 'integer'; minimum: number; maximum: number }
  | { type: 'boolean' }
  | { type: 'enum'; values: readonly string[] }
  | { type: 'const'; value: string | number | boolean }
  | { type: 'nullable'; inner: Descriptor }
  | { type: 'array'; items: Descriptor; minItems: number; maxItems: number }
  | { type: 'object'; properties: Record<string, Descriptor>; required: readonly string[] }
  | { type: 'protocol-object'; kinds: readonly string[] }
  | { type: 'union'; options: readonly Descriptor[] };

export interface Shape<T> {
  readonly describe: Descriptor;
  parse(value: unknown, path?: string): T;
}

export type Infer<S> = S extends Shape<infer T> ? T : never;

export class ShapeError extends Error {
  constructor(readonly path: string, readonly expected: string) {
    super(`${path || '<root>'}: expected ${expected}`);
  }
}

const fail = (path: string, expected: string): never => {
  throw new ShapeError(path, expected);
};

export function text(minLength: number, maxLength: number): Shape<string> {
  return {
    describe: { type: 'string', minLength, maxLength },
    parse(value, path = '') {
      if (typeof value !== 'string') return fail(path, 'string');
      const scalars = [...value].length;
      if (scalars < minLength || scalars > maxLength) fail(path, `${minLength}..${maxLength} characters`);
      return value;
    },
  };
}

export function pattern<T extends string = string>(source: string, bounds: { minLength?: number; maxLength?: number } = {}): Shape<T> {
  const regex = new RegExp(source);
  return {
    describe: { type: 'string', pattern: source, ...bounds },
    parse(value, path = '') {
      if (typeof value !== 'string' || !regex.test(value)) return fail(path, `string matching ${source}`);
      const { minLength = 0, maxLength = Infinity } = bounds;
      if (value.length < minLength || value.length > maxLength) fail(path, `${minLength}..${maxLength} characters`);
      return value as T;
    },
  };
}

export function integer(minimum: number, maximum: number): Shape<number> {
  return {
    describe: { type: 'integer', minimum, maximum },
    parse(value, path = '') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
        fail(path, `integer ${minimum}..${maximum}`);
      }
      return value as number;
    },
  };
}

export const boolean: Shape<boolean> = {
  describe: { type: 'boolean' },
  parse: (value, path = '') => (typeof value === 'boolean' ? value : fail(path, 'boolean')),
};

export function oneOf<const V extends readonly string[]>(values: V): Shape<V[number]> {
  return {
    describe: { type: 'enum', values },
    parse: (value, path = '') =>
      typeof value === 'string' && values.includes(value) ? (value as V[number]) : fail(path, values.join(' | ')),
  };
}

export function literal<const V extends string | number | boolean>(expected: V): Shape<V> {
  return {
    describe: { type: 'const', value: expected },
    parse: (value, path = '') => (value === expected ? expected : fail(path, JSON.stringify(expected))),
  };
}

export function nullable<T>(inner: Shape<T>): Shape<T | null> {
  return {
    describe: { type: 'nullable', inner: inner.describe },
    parse: (value, path = '') => (value === null ? null : inner.parse(value, path)),
  };
}

export function array<T>(items: Shape<T>, minItems: number, maxItems: number): Shape<T[]> {
  return {
    describe: { type: 'array', items: items.describe, minItems, maxItems },
    parse(value, path = '') {
      if (!Array.isArray(value)) return fail(path, 'array');
      if (value.length < minItems || value.length > maxItems) fail(path, `${minItems}..${maxItems} items`);
      return value.map((item, index) => items.parse(item, `${path}[${index}]`));
    },
  };
}

type Fields = Record<string, Shape<unknown>>;
type Simplify<T> = { [K in keyof T]: T[K] } & {};
type ObjectOf<R extends Fields, O extends Fields> = Simplify<
  { [K in keyof R]: Infer<R[K]> } & { [K in keyof O]?: Infer<O[K]> }
>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

/** A closed object (additionalProperties: false). */
export function object<R extends Fields, O extends Fields = {}>(required: R, optional?: O): Shape<ObjectOf<R, O>> {
  const all: Fields = { ...optional, ...required };
  const properties: Record<string, Descriptor> = {};
  for (const [key, shape] of Object.entries(all)) properties[key] = shape.describe;
  return {
    describe: { type: 'object', properties, required: Object.keys(required) },
    parse(value, path = '') {
      if (!isPlainObject(value)) return fail(path, 'object');
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        const shape = all[key];
        if (!shape) fail(`${path}.${key}`, 'no such property');
        else out[key] = shape.parse(value[key], `${path}.${key}`);
      }
      for (const key of Object.keys(required)) if (!(key in value)) fail(`${path}.${key}`, 'required property');
      return out as ObjectOf<R, O>;
    },
  };
}

function isJson(value: unknown, depth: number): value is JsonValue {
  if (depth > 64) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (Array.isArray(value)) return value.every((item) => isJson(item, depth + 1));
  return isPlainObject(value) && Object.values(value).every((item) => isJson(item, depth + 1));
}

/** Version 2 is accepted only for publication records (see protocolObject below). */
export type ProtocolObject<K extends string> = { readonly v: 1 | 2; readonly kind: K; readonly [field: string]: JsonValue };

/**
 * A signed protocol object whose full structure belongs to @manifest/protocol, which does
 * not yet export it. Disk reads check that it is JSON with v 1 and an expected kind; the
 * protocol verifier owns everything else.
 */
export function protocolObject<const K extends readonly string[]>(kinds: K): Shape<ProtocolObject<K[number]>> {
  return {
    describe: { type: 'protocol-object', kinds },
    parse(value, path = '') {
      if (!isPlainObject(value) || !isJson(value, 0)) return fail(path, 'protocol JSON object');
      // Version 2 changed the publication record (DESIGN.md MP2-012) and the asset (MP2-170) among the kinds stored here.
      const version = value.kind === 'publication' || value.kind === 'asset' ? [1, 2] : [1];
      if (!version.includes(value.v as number) || typeof value.kind !== 'string' || !kinds.includes(value.kind)) fail(path, `v 1 ${kinds.join(' | ')}, or v 2 publication | asset`);
      return value as ProtocolObject<K[number]>;
    },
  };
}

/** One of several shapes, tried in order; the error names the last failure. */
export function union<const T extends readonly Shape<unknown>[]>(options: T): Shape<Infer<T[number]>> {
  return {
    describe: { type: 'union', options: options.map((o) => o.describe) },
    parse(value, path = '') {
      let last: unknown = null;
      for (const option of options) {
        try {
          return option.parse(value, path) as Infer<T[number]>;
        } catch (error) {
          if (!(error instanceof ShapeError)) throw error;
          last = error;
        }
      }
      throw last ?? new ShapeError(path, 'no option');
    },
  };
}
