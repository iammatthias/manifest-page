import { fail } from './errors';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_SAFE = 9_007_199_254_740_991;

export function canonicalize(value: JsonValue): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > MAX_SAFE || Object.is(value, -0)) {
      fail('INVALID_JSON', 'protocol numbers are non-negative safe integers');
    }
    return String(value);
  }
  if (typeof value === 'string') {
    if (!value.isWellFormed()) fail('INVALID_JSON', 'unpaired surrogate');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const members = Object.keys(value)
    .sort()
    .map((key) => `${canonicalize(key)}:${canonicalize(value[key]!)}`);
  return `{${members.join(',')}}`;
}

const MAX_DEPTH = 32;
const NUMBER = /(?:0|[1-9]\d*)(?![\d.eE])/y;
const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
const WHITESPACE = /[ \t\n\r]*/y;

export function parseProtocolJson(text: string): unknown {
  let at = 0;

  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (!found) return undefined;
    at = pattern.lastIndex;
    return found[0];
  };
  const skip = () => void match(WHITESPACE);
  const expect = (char: string) => {
    if (text[at] !== char) fail('INVALID_JSON', `invalid JSON at ${at}`);
    at++;
  };
  const string = (): string => {
    const token = match(STRING);
    if (token === undefined) fail('INVALID_JSON', `invalid JSON string at ${at}`);
    const decoded = JSON.parse(token) as string;
    if (!decoded.isWellFormed()) fail('INVALID_JSON', `unpaired surrogate at ${at}`);
    return decoded;
  };

  const value = (depth: number): unknown => {
    if (depth > MAX_DEPTH) fail('SIZE_LIMIT', 'JSON nesting exceeds 32 levels');
    skip();
    const char = text[at];
    if (char === '{') {
      at++;
      const object: Record<string, unknown> = Object.create(null);
      skip();
      if (text[at] === '}') return at++, object;
      for (;;) {
        skip();
        const key = string();
        if (key in object) fail('INVALID_JSON', `duplicate member ${JSON.stringify(key)}`);
        skip();
        expect(':');
        object[key] = value(depth + 1);
        skip();
        if (text[at] === ',') at++;
        else return expect('}'), object;
      }
    }
    if (char === '[') {
      at++;
      const array: unknown[] = [];
      skip();
      if (text[at] === ']') return at++, array;
      for (;;) {
        array.push(value(depth + 1));
        skip();
        if (text[at] === ',') at++;
        else return expect(']'), array;
      }
    }
    if (char === '"') return string();
    for (const [literal, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(literal, at)) return (at += literal.length), result;
    }
    const number = match(NUMBER);
    if (number === undefined || !Number.isSafeInteger(Number(number))) fail('INVALID_JSON', `invalid JSON at ${at}`);
    return Number(number);
  };

  const result = value(0);
  skip();
  if (at !== text.length) fail('INVALID_JSON', `trailing JSON at ${at}`);
  return result;
}
