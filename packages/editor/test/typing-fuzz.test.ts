import type { Node } from 'prosemirror-model';
import { describe, expect, test } from 'bun:test';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { meaning, random } from './generate';
import { randomAction, viewOver } from './keyboard';

const { nodes } = schema;

/** Whether each list is tight, in document order. */
const spacing = (doc: Node) => {
  const out: boolean[] = [];
  // An item with several blocks is written loose whatever the flag says: Markdown needs the blank line.
  // (A paragraph of nothing but line breaks and spaces is not written at all.)
  const blank = (child: Node) => child.type.name === 'paragraph' && serializeMarkdown(schema.nodes.doc.create(null, child)) === '';
  const blocks = (item: Node) => item.content.content.filter((child) => !blank(child)).length;
  const single = (list: Node) => list.content.content.every((item) => blocks(item) <= 1);
  doc.descendants((node) => void ('tight' in node.attrs && out.push(node.attrs['tight'] && single(node))));
  return out;
};

describe('anything typed in Write mode reads back as the same document', () => {
  const CASES = Number(process.env['TYPING_CASES'] ?? 300);
  test(`${CASES} random keyboard and toolbar sessions`, () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const r = random(seed);
      const view = viewOver(nodes.doc.create(null, nodes.paragraph.create()));
      const log: string[] = [];
      for (let step = 0; step < 40; step++) {
        log.push(randomAction(r, view));
        const written = serializeMarkdown(view.state.doc);
        const again = parseMarkdown(written);
        const context = `seed ${seed} after ${log.join(', ')}\n${JSON.stringify(written)}\n${JSON.stringify(view.state.doc.toJSON())}\n${again}`;
        let literal = 0;
        again.descendants((node) => void (node.type === nodes.literal_block && literal++));
        expect(literal, context).toBe(0);
        expect(meaning(again), context).toEqual(meaning(view.state.doc));
        expect(serializeMarkdown(again), context).toBe(written);
        expect(spacing(again), context).toEqual(spacing(view.state.doc));
      }
    }
  }, 120_000);
});
