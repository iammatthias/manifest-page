import { ELEMENTS } from './policy';
import type { InertNode } from './tree';

/** Text and attribute values escape the same four characters, as the CommonMark reference renderer does. */
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The one emitted byte form of manifest-html/1: lowercase tags, attributes in policy-table
 * order with double-quoted escaped values, no whitespace between blocks, and void elements
 * written without a trailing solidus. Text keeps its LF line endings.
 */
export function serializeInert(nodes: readonly InertNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      out += escape(node.value);
      continue;
    }
    const spec = ELEMENTS[node.tag];
    const attrs = node.attrs as Readonly<Record<string, string | undefined>>;
    out += `<${node.tag}`;
    for (const { name } of spec.attributes) {
      const value = attrs[name];
      if (value !== undefined) out += ` ${name}="${escape(value)}"`;
    }
    out += '>';
    if (spec.content !== 'void') out += `${serializeInert(node.children)}</${node.tag}>`;
  }
  return out;
}
