import { describe, expect, test } from 'bun:test';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { insertImage, removeLink, setBlock, setLink, toggleTool, toolbarState, wrapCommands } from '../src/rich/commands';

/** A state over `markdown` with the selection covering the first occurrence of `text` (or a cursor before it). */
function stateAt(markdown: string, text: string, cursor = false): EditorState {
  const doc = parseMarkdown(markdown);
  let from = -1;
  doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text!.includes(text)) from = pos + node.text!.indexOf(text);
  });
  if (from < 0) throw new Error(`no ${text}`);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, cursor ? from : from + text.length) });
}

function run(state: EditorState, command: Command): string {
  let next = state;
  expect(command(state, (tr) => (next = state.apply(tr)))).toBe(true);
  return serializeMarkdown(next.doc);
}

describe('formatting commands', () => {
  test('bold, italic and code toggle on the selected range', () => {
    expect(run(stateAt('one two\n', 'two'), toggleTool('bold'))).toBe('one **two**\n');
    expect(run(stateAt('one two\n', 'one'), toggleTool('italic'))).toBe('*one* two\n');
    expect(run(stateAt('one two\n', 'two'), toggleTool('code'))).toBe('one `two`\n');
    expect(run(stateAt('one **two**\n', 'two'), toggleTool('bold'))).toBe('one two\n');
  });

  test('block types: headings 1 to 6, paragraph and code block', () => {
    expect(run(stateAt('Title\n', 'Title', true), setBlock({ kind: 'heading', level: 3 }))).toBe('### Title\n');
    expect(run(stateAt('## Title\n', 'Title', true), setBlock({ kind: 'paragraph' }))).toBe('Title\n');
    expect(run(stateAt('x = 1\n', 'x', true), setBlock({ kind: 'code_block' }))).toBe('```\nx = 1\n```\n');
  });

  test('quote and lists toggle, and a list button switches the list kind', () => {
    expect(run(stateAt('said\n', 'said', true), wrapCommands.quote)).toBe('> said\n');
    expect(run(stateAt('> said\n', 'said', true), wrapCommands.quote)).toBe('said\n');
    expect(run(stateAt('item\n', 'item', true), wrapCommands.bulletList)).toBe('- item\n');
    expect(run(stateAt('- item\n', 'item', true), wrapCommands.bulletList)).toBe('item\n');
    expect(run(stateAt('- a\n- b\n', 'b', true), wrapCommands.orderedList)).toBe('1. a\n2. b\n');
  });

  test('links accept the dialect schemes only', () => {
    expect(run(stateAt('see site\n', 'site'), setLink('https://example.com'))).toBe('see [site](https://example.com)\n');
    expect(run(stateAt('see [site](https://a.example)\n', 'site', true), setLink('mailto:a@b.example'))).toBe(
      'see [site](mailto:a@b.example)\n',
    );
    expect(run(stateAt('see [site](https://a.example)\n', 'it', true), removeLink)).toBe('see site\n');
    for (const href of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'https://user:pw@a.example', 'blob:x']) {
      expect(setLink(href)(stateAt('see site\n', 'site'))).toBe(false);
    }
  });

  test('images insert only asset references', () => {
    expect(run(stateAt('a\n', 'a'), insertImage({ src: 'asset:sha256-x', alt: 'Hills' }))).toBe('![Hills](asset:sha256-x)\n');
    expect(insertImage({ src: 'https://a.example/x.png', alt: '' })(stateAt('a\n', 'a'))).toBe(false);
  });
});

describe('toolbar state follows the selection', () => {
  test('marks, quote, list and block type', () => {
    const state = toolbarState(stateAt('> - **bold** *it*\n', 'bold'));
    expect(state.bold).toEqual({ active: true, enabled: true });
    expect(state.italic.active).toBe(false);
    expect(state.quote.active).toBe(true);
    expect(state.bulletList.active).toBe(true);
    expect(state.orderedList.active).toBe(false);
    expect(state.blockType).toEqual({ kind: 'paragraph' });
  });

  test('heading level and link address', () => {
    const state = toolbarState(stateAt('## A [link](https://a.example)\n', 'in', true));
    expect(state.blockType).toEqual({ kind: 'heading', level: 2 });
    expect(state.link).toEqual({ active: true, enabled: true, href: 'https://a.example' });
  });

  test('inside a code block, marks, links and images are unavailable', () => {
    const state = toolbarState(stateAt('```\ncode\n```\n', 'code'));
    expect(state.blockType).toEqual({ kind: 'code_block' });
    expect(state.bold.enabled).toBe(false);
    expect(state.link.enabled).toBe(false);
    expect(state.image.enabled).toBe(false);
  });
});

describe('pasted HTML styles', () => {
  test('styles move to an inert attribute and <style> blocks are dropped', async () => {
    const { neutralizeStyles } = await import('../src/rich/paste-html');
    expect(neutralizeStyles('<style>p{}</style><b style="font-weight:normal"><span style=\'font-weight:700\'>x</span></b>')).toBe(
      '<b data-mp-style="font-weight:normal"><span data-mp-style=\'font-weight:700\'>x</span></b>',
    );
    expect(neutralizeStyles('<p title="style=x">style="kept as text"</p>')).toBe('<p title="style=x">style="kept as text"</p>');
  });
});
