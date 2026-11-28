import { describe, expect, test } from 'bun:test';
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { findUnsupportedSyntax } from '../src/markdown/unsupported';
import { insertImage, toggleTool, wrapCommands } from '../src/rich/commands';
import { HASH, meaning } from './generate';
import { type FakeView, press, type, viewOver } from './keyboard';

const { nodes } = schema;

const empty = () => viewOver(nodes.doc.create(null, nodes.paragraph.create()));
const literals = (doc: Node) => {
  let count = 0;
  doc.descendants((node) => void (node.type === nodes.literal_block && count++));
  return count;
};

/** Whether each list is tight, in document order: a loose list spaces its items apart. */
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

/** Saves the document as Markdown and reads it back, as leaving Write mode and returning does. */
function expectSameAfterReload(view: FakeView): string {
  const written = serializeMarkdown(view.state.doc);
  const again = parseMarkdown(written);
  expect(findUnsupportedSyntax(written), written).toEqual([]);
  expect(literals(again), written).toBe(0);
  expect(meaning(again), written).toEqual(meaning(view.state.doc));
  expect(serializeMarkdown(again), written).toBe(written);
  expect(spacing(again), written).toEqual(spacing(view.state.doc));
  return written;
}

const shiftEnter = (view: FakeView) => press(view, 'Enter', { shift: true });

describe('what a writer types reads back as the same text', () => {
  test('two line breaks in a row between sentences (the owner’s report)', () => {
    for (const space of [' ', ' ']) {
      const view = empty();
      type(view, `This is a test post.${space}`);
      shiftEnter(view);
      shiftEnter(view);
      type(view, 'It does not have a lot of text.');
      expectSameAfterReload(view);
    }
  });

  test('a line starting with -: after a line break is text, not a table', () => {
    const view = empty();
    type(view, 'a');
    shiftEnter(view);
    type(view, '-:');
    expect(expectSameAfterReload(view)).toBe('a\\\n\\-:\n');
  });

  test('code over an image or a line break keeps the image and the break', () => {
    const view = empty();
    type(view, 'a');
    shiftEnter(view);
    insertImage({ src: `asset:${HASH}`, alt: 'hills' })(view.state, view.dispatch);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, view.state.doc.content.size - 1)));
    toggleTool('code')(view.state, view.dispatch);
    expectSameAfterReload(view);
  });

  test('italic text that starts with a no-break space right after a line break', () => {
    const view = empty();
    type(view, 'x');
    shiftEnter(view);
    toggleTool('italic')(view.state, view.dispatch);
    type(view, ' a');
    expectSameAfterReload(view);
  });

  test('spaces in several runs before a line break', () => {
    const view = empty();
    toggleTool('italic')(view.state, view.dispatch);
    type(view, '| ');
    toggleTool('italic')(view.state, view.dispatch);
    type(view, '\t');
    shiftEnter(view);
    type(view, 'b');
    expectSameAfterReload(view);
  });

  test('a line ending carried out of a code block becomes a line break', () => {
    const view = empty();
    view.dispatch(view.state.tr.insertText('a\nb', 1));
    expect(view.state.doc.toString()).toBe('doc(paragraph("a", hard_break, "b"))');
    expectSameAfterReload(view);
  });

  test('a numbered list after another list in a quote keeps both tight', () => {
    const view = empty();
    wrapCommands.quote(view.state, view.dispatch);
    type(view, '- a');
    press(view, 'Enter');
    press(view, 'Enter');
    type(view, '3. b');
    press(view, 'Enter');
    press(view, 'Enter');
    type(view, '- ');
    expect(view.state.doc.toString()).toBe('doc(blockquote(bullet_list(list_item(paragraph("a"))), ordered_list(list_item(paragraph("b"))), bullet_list(list_item(paragraph))))');
    expectSameAfterReload(view);
  });
});

describe('line breaks with spaces around them stay editable text', () => {
  // The owner's draft: a space before the first break. It opened as a literal block.
  for (const source of ['This is a test post. \\\n\\\nIt does not have a lot of text.\n', 'a\t\\\nb\n', '\\\nopening break\n', '> a \\\n> b\n', '- a \\\n  b\n']) {
    test(JSON.stringify(source), () => {
      const doc = parseMarkdown(source);
      expect(literals(doc)).toBe(0);
      expect(serializeMarkdown(doc)).toBe(source);
    });
  }

  test('a line break at the start of a paragraph is kept', () => {
    const view = empty();
    shiftEnter(view);
    type(view, 'after');
    expect(expectSameAfterReload(view)).toBe('\\\nafter\n');
  });
});
