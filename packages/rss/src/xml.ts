/**
 * The only way this package writes XML. Element and attribute names come from a closed set, and
 * every text and attribute value is escaped here, so no caller can emit markup or a malformed
 * document. A character XML 1.0 cannot represent fails the build with UnrepresentableText rather
 * than being dropped or replaced (RSS-EXTENSION.md, optional adapter contract).
 */

/** Every element an RSS 2.0 feed from this package may contain. */
export type ElementName =
  | 'rss'
  | 'channel'
  | 'title'
  | 'link'
  | 'description'
  | 'generator'
  | 'docs'
  | 'lastBuildDate'
  | 'item'
  | 'guid'
  | 'pubDate'
  | 'manifest:publisher'
  | 'manifest:publication'
  | 'manifest:head'
  | 'manifest:size';

export type AttributeName = 'version' | 'xmlns:manifest' | 'isPermaLink';

export type XmlNode = string | XmlElement;
export type XmlElement = { name: ElementName; attrs?: Partial<Record<AttributeName, string>>; children: readonly XmlNode[] };

export const element = (name: ElementName, children: readonly XmlNode[] | string = [], attrs?: XmlElement['attrs']): XmlElement => ({
  name,
  children: typeof children === 'string' ? [children] : children,
  ...(attrs ? { attrs } : {}),
});

/** A value with a character outside the XML 1.0 Char production. */
export class UnrepresentableText extends Error {
  constructor(readonly codePoint: number) {
    super(`U+${codePoint.toString(16).toUpperCase().padStart(4, '0')} cannot be represented in XML 1.0`);
  }
}

// XML 1.0 section 2.2: #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF].
// With the u flag a lone surrogate is its own code point, so it falls outside every range.
const ILLEGAL = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

/** The first character in `value` that XML 1.0 cannot carry, or null. */
export function unrepresentable(value: string): number | null {
  const match = ILLEGAL.exec(value);
  return match ? match[0].codePointAt(0)! : null;
}

function checked(value: string): string {
  const bad = unrepresentable(value);
  if (bad !== null) throw new UnrepresentableText(bad);
  return value;
}

const escapeText = (value: string) => checked(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Attribute values also escape the quote and the whitespace that attribute normalization would fold.
const escapeAttribute = (value: string) =>
  escapeText(value).replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');

function write(node: XmlNode, out: string[]) {
  if (typeof node === 'string') {
    out.push(escapeText(node));
    return;
  }
  out.push('<', node.name);
  for (const [name, value] of Object.entries(node.attrs ?? {})) {
    if (value !== undefined) out.push(' ', name, '="', escapeAttribute(value), '"');
  }
  if (node.children.length === 0) {
    out.push('/>');
    return;
  }
  out.push('>');
  for (const child of node.children) write(child, out);
  out.push('</', node.name, '>');
}

/** The document with its XML declaration. Throws UnrepresentableText for an unrepresentable value. */
export function serialize(root: XmlElement): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>\n'];
  write(root, out);
  out.push('\n');
  return out.join('');
}
