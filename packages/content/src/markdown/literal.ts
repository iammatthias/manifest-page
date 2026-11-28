import type { Diagnostic, UnsupportedConstruct } from '../diagnostic';
import { matchingRuns } from './cost';

/**
 * The characters a keep-as-literal edit escapes, per construct. Each is ASCII punctuation, so a
 * backslash before it is a CommonMark escape that renders the character itself.
 */
const ESCAPED: Readonly<Record<'raw-html' | Exclude<UnsupportedConstruct, 'image-title' | 'nested-link'>, string>> = {
  'raw-html': '<',
  table: '|',
  'task-list': '[',
  strikethrough: '~',
  footnote: '[',
  math: '$',
  directive: ':',
};

/**
 * MP-CNT-002 keep-as-literal: escapes the syntax a diagnostic points at, so the source keeps it
 * as text and the signed source records the choice. Only characters inside the diagnostic's
 * range change, each gaining one backslash. Characters inside code spans, and ones already
 * escaped, are left alone. One call handles one diagnostic; compile again for the rest.
 */
export function keepAsLiteral(source: string, diagnostic: Diagnostic): string {
  if (diagnostic.action !== 'keep-as-literal') throw new Error(`a ${diagnostic.code} diagnostic has no keep-as-literal action`);
  const key = diagnostic.code === 'unsupported-syntax' ? diagnostic.construct : diagnostic.code;
  if (!(key in ESCAPED)) throw new Error(`no keep-as-literal rewrite for ${key}`);
  const target = ESCAPED[key as keyof typeof ESCAPED];
  const { start, end } = diagnostic.range;
  if (start.offset < 0 || end.offset > source.length || start.offset > end.offset) throw new RangeError('the diagnostic range is outside this source');

  const range = source.slice(start.offset, end.offset);
  const spans = matchingRuns(range, '`');
  let out = source.slice(0, start.offset);
  for (let i = 0; i < range.length; i++) {
    const span = spans.get(i);
    if (span !== undefined) {
      out += range.slice(i, span);
      i = span - 1;
      continue;
    }
    const c = range[i]!;
    const escaped = backslashesBefore(source, start.offset + i) % 2 === 1;
    // A directive is escaped at the first colon of its run, and a footnote at the [ of [^; the
    // rest of a footnote definition, links included, stays as written.
    const first = target !== ':' || range[i - 1] !== ':';
    const footnote = key !== 'footnote' || range[i + 1] === '^';
    if (c === target && !escaped && first && footnote) out += '\\';
    out += c;
  }
  return out + source.slice(end.offset);
}

function backslashesBefore(source: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && source[i] === '\\'; i--) count++;
  return count;
}
