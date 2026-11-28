/**
 * Parser combinators for operation params (MP-API-002): unknown members are rejected and every
 * failure names its JSON pointer. Each operation's parser lives with its definition in ops/.
 */
import { parseBranding } from '@manifest/content';
import type { Branding, Timestamp } from '@manifest/protocol';
import { EXPIRY_CHOICES, type ExpirySeconds } from '@manifest/protocol/v2';
import { fail, isLocalId } from './envelope';

export type Parser<T> = (value: unknown, path: string) => T;
export type Parsed<P> = P extends Parser<infer T> ? T : never;

const invalid = (path: string, expected: string): never => fail('INVALID_ARGUMENT', `expected ${expected}`, { fieldPath: path });

const HASH = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;
const scalars = (text: string) => [...text].length;

export const localId: Parser<string> = (value, path) => (isLocalId(value) ? value : invalid(path, 'a lowercase UUIDv4'));
export const hash: Parser<string> = (value, path) => (typeof value === 'string' && HASH.test(value) ? value : invalid(path, 'a full hash'));
export const boolean: Parser<boolean> = (value, path) => (typeof value === 'boolean' ? value : invalid(path, 'a boolean'));

export const integer =
  (min: number, max: number): Parser<number> =>
  (value, path) =>
    Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : invalid(path, `an integer ${min}-${max}`);

export const revision = integer(0, Number.MAX_SAFE_INTEGER);

export const text =
  (min: number, max: number): Parser<string> =>
  (value, path) =>
    typeof value === 'string' && scalars(value) >= min && scalars(value) <= max ? value : invalid(path, `text of ${min}-${max} characters`);

export const base64url =
  (maxLength: number): Parser<string> =>
  (value, path) =>
    typeof value === 'string' && value.length <= maxLength && BASE64URL.test(value) ? value : invalid(path, 'unpadded Base64url');

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** A protocol Timestamp: UTC, milliseconds, the form the schema's date-time pattern allows. */
export const timestamp: Parser<Timestamp> = (value, path) => (typeof value === 'string' && TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) ? (value as Timestamp) : invalid(path, 'a UTC timestamp such as 2027-05-03T10:00:00.000Z'));

/** One of the lengths a publication's expiry may take (MP2-153): 1 day, 1 week, 30 days or 365 days, in seconds. */
export const expirySeconds: Parser<ExpirySeconds> = (value, path) =>
  (EXPIRY_CHOICES as readonly unknown[]).includes(value) ? (value as ExpirySeconds) : invalid(path, EXPIRY_CHOICES.join(' | '));

export const oneOf =
  <const T extends readonly string[]>(options: T): Parser<T[number]> =>
  (value, path) =>
    typeof value === 'string' && options.includes(value) ? (value as T[number]) : invalid(path, options.join(' | '));

export const nullable =
  <T>(inner: Parser<T>): Parser<T | null> =>
  (value, path) =>
    value === null ? null : inner(value, path);

export const array =
  <T>(item: Parser<T>, max: number): Parser<T[]> =>
  (value, path) => {
    if (!Array.isArray(value) || value.length > max) return invalid(path, `an array of at most ${max}`);
    return value.map((entry, i) => item(entry, `${path}/${i}`));
  };

export const branding: Parser<Branding> = (value, path) => {
  const parsed = parseBranding(value);
  return parsed.ok ? { ...parsed.branding } : invalid(`${path}/${parsed.field}`.replace(/\/$/, ''), 'v1 branding');
};

type Fields = Record<string, Parser<unknown>>;
type ObjectOf<R extends Fields, O extends Fields> = { [K in keyof R]: Parsed<R[K]> } & { [K in keyof O]?: Parsed<O[K]> };

/** An object with exactly the required members and, optionally, the optional ones. */
export const object =
  <R extends Fields, O extends Fields = {}>(required: R, optional: O = {} as O): Parser<ObjectOf<R, O>> =>
  (value, path) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid(path, 'an object');
    const input = value as Record<string, unknown>;
    const unknown = Object.keys(input).find((key) => !Object.hasOwn(required, key) && !Object.hasOwn(optional, key));
    if (unknown !== undefined) fail('INVALID_ARGUMENT', 'unknown member', { fieldPath: `${path}/${unknown}` });
    const out: Record<string, unknown> = {};
    for (const [key, parse] of Object.entries(required)) {
      if (!Object.hasOwn(input, key)) fail('INVALID_ARGUMENT', 'missing member', { fieldPath: `${path}/${key}` });
      out[key] = parse(input[key], `${path}/${key}`);
    }
    for (const [key, parse] of Object.entries(optional)) if (Object.hasOwn(input, key)) out[key] = parse(input[key], `${path}/${key}`);
    return out as ObjectOf<R, O>;
  };

/** A list cursor: null for the first page. */
export const cursor = nullable(text(0, 4096));
export const outputFormat = oneOf(['url', 'file'] as const);
