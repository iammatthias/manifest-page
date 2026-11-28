import { parse, postprocess, preprocess } from 'micromark';
import { directive } from 'micromark-extension-directive';
import { gfm } from 'micromark-extension-gfm';
import { math } from 'micromark-extension-math';
import type { Diagnostic, UnsupportedConstruct } from '../diagnostic';

/**
 * Tokens that mark excluded extension syntax. The detection pass parses with the extensions
 * switched on purely to locate them; the emitted HTML always comes from the plain CommonMark
 * pass in compile.ts.
 */
const EXCLUDED: Readonly<Record<string, UnsupportedConstruct>> = {
  table: 'table',
  taskListCheck: 'task-list',
  strikethrough: 'strikethrough',
  gfmFootnoteCall: 'footnote',
  gfmFootnoteDefinition: 'footnote',
  mathFlow: 'math',
  mathText: 'math',
  directiveContainer: 'directive',
  directiveLeaf: 'directive',
  directiveText: 'directive',
};

const MESSAGES: Readonly<Record<UnsupportedConstruct, string>> = {
  table: 'Tables are not supported.',
  'task-list': 'Task list checkboxes are not supported.',
  strikethrough: 'Strikethrough is not supported.',
  footnote: 'Footnotes are not supported.',
  math: 'Math is not supported.',
  directive: 'Directives such as :name[text] are not supported.',
  'image-title': 'Image titles are not supported. Remove the quoted title after the image address.',
  'nested-link': 'A link cannot contain another link.',
};

export const RAW_HTML_MESSAGE = 'HTML is allowed only inside code.';

export const unsupportedMessage = (construct: UnsupportedConstruct) => MESSAGES[construct];

// Single-dollar math has its own pass: a $…$ span read as math hides any syntax inside it, and
// most such spans are prices that must be checked as ordinary text.
const extensions = [gfm(), math({ singleDollarTextMath: false }), directive()];
const singleDollar = [math()];

type Token = Events[number][1];

const rangeOf = (token: Token) => ({
  start: { line: token.start.line, column: token.start.column, offset: token.start.offset },
  end: { line: token.end.line, column: token.end.column, offset: token.end.offset },
});

/**
 * Single-dollar math follows Pandoc's rule so prices stay text: the content may not start or end
 * with whitespace, and the closing dollar may not be followed by a digit. "$5 and $10" is text.
 */
function isSingleDollarPrice(source: string, token: Token): boolean {
  const content = source.slice(token.start.offset + 1, token.end.offset - 1);
  return /^\s|\s$/.test(content) || content === '' || /^[0-9]/.test(source.slice(token.end.offset, token.end.offset + 1));
}

/**
 * Excluded extension syntax, and raw HTML inside image descriptions, which mdast flattens into
 * the alt text where the compiler can no longer see it.
 */
export function detectExcludedSyntax(source: string): Diagnostic[] {
  const events = eventsOf(source, extensions);
  const diagnostics: Diagnostic[] = source.includes('$') ? singleDollarMath(source) : [];
  let imageDepth = 0;
  events.forEach(([kind, token], index) => {
    if (token.type === 'image') imageDepth += kind === 'enter' ? 1 : -1;
    if (kind !== 'enter') return;
    if (token.type === 'htmlText' && imageDepth > 0) {
      diagnostics.push({ code: 'raw-html', message: RAW_HTML_MESSAGE, action: 'keep-as-literal', range: rangeOf(token) });
      return;
    }
    const construct = EXCLUDED[token.type];
    if (construct === undefined) return;
    // A bare text directive (":name") is how "10:30" and "Re:Zero" tokenize. Only one with a
    // [label] or {attributes} reads as directive syntax.
    if (token.type === 'directiveText' && !hasLabelOrAttributes(events, index)) return;
    diagnostics.push({ code: 'unsupported-syntax', construct, message: MESSAGES[construct], action: 'keep-as-literal', range: rangeOf(token) });
  });
  return diagnostics;
}

type Events = ReturnType<typeof postprocess>;

type Extensions = NonNullable<Parameters<typeof parse>[0]>['extensions'];

const eventsOf = (source: string, use: Extensions): Events =>
  postprocess(parse({ extensions: use }).document().write(preprocess()(source, undefined, true)));

/** Inline math between single dollars that does not read as a price. */
function singleDollarMath(source: string): Diagnostic[] {
  return eventsOf(source, singleDollar)
    .filter(([kind, token]) => kind === 'enter' && token.type === 'mathText' && source[token.start.offset + 1] !== '$' && !isSingleDollarPrice(source, token))
    .map(([, token]) => ({ code: 'unsupported-syntax', construct: 'math', message: MESSAGES.math, action: 'keep-as-literal', range: rangeOf(token) }));
}

function hasLabelOrAttributes(events: Events, enterIndex: number): boolean {
  const directiveToken = events[enterIndex]![1];
  for (let index = enterIndex + 1; index < events.length; index++) {
    const [kind, token] = events[index]!;
    if (kind === 'exit' && token === directiveToken) return false;
    if (token.type === 'directiveTextLabel' || token.type === 'directiveTextAttributes') return true;
  }
  return false;
}
