import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { EditorState, TextSelection } from 'prosemirror-state';
import { pasteFromHtml, pasteMessage, readMarkdownImport, remoteImages, replaceImage } from '../src/markdown/convert';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { EDIT_KIND, editKind, richPlugins, type PasteSummary } from '../src/rich/plugins';
import { compileMarkdown, htmlToMarkdown, keepAsLiteral } from '@manifest/content';
import { findUnsupportedSyntax } from '../src/markdown/unsupported';
import { analyzeSource } from '../src/markdown/analysis';
import type { AnalysisService, ConversionService, DroppedKind } from '../src/services';

const HASH = 'InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0';

/** A converter that answers with fixed Markdown and records what it was given. */
function converter(markdown: string, discarded: ConversionService extends { htmlToMarkdown(h: string): infer R } ? R extends { dropped: infer D } ? D : never : never = []) {
  const seen: string[] = [];
  const service: ConversionService = {
    htmlToMarkdown: (html) => (seen.push(html), { markdown, dropped: discarded }),
    keepAsLiteral: (source) => source,
  };
  return { service, seen };
}

describe('pasted HTML goes through the host converter', () => {
  test('the converter’s Markdown becomes document content, through the one parser', () => {
    const { service, seen } = converter('Hi **there**\n', [{ kind: 'active-content', count: 1 }]);
    const { slice, summary } = pasteFromHtml('<p>Hi <b>there</b><script>x()</script></p>', service);
    expect(seen).toEqual(['<p>Hi <b>there</b><script>x()</script></p>']);
    expect(slice.content.textBetween(0, slice.content.size)).toBe('Hi there');
    expect(summary).toEqual({ dropped: [{ kind: 'active-content', count: 1 }], remoteImages: 0 });
  });

  test('remote and data: images are discarded and reported as removed (F5)', () => {
    const { service } = converter(`Before![far](https://example.com/x.png)![svg](data:image/svg+xml,%3Csvg/%3E)![here](asset:${HASH})After\n`);
    const { slice, summary } = pasteFromHtml('<p>Before<img src="https://example.com/x.png" alt="far">After</p>', service);
    const sources: string[] = [];
    slice.content.descendants((node) => void (node.type === schema.nodes.image && sources.push(node.attrs['src'])));
    expect(sources).toEqual([`asset:${HASH}`]);
    expect(summary).toEqual({ dropped: [{ kind: 'remote-media', count: 2 }], remoteImages: 0 });
    expect(pasteMessage(summary)).toBe('Pasted. Removed 2 remote images or videos.');
  });

  test('the summary names what was removed and what needs a local copy', () => {
    const summary: PasteSummary = { dropped: [{ kind: 'active-content', count: 2 }, { kind: 'form-control', count: 1 }, { kind: 'unsafe-link', count: 1 }], remoteImages: 1 };
    expect(pasteMessage(summary)).toBe('Pasted. Removed 2 scripts or embeds, 1 form control and 1 unsafe link. 1 image is not on this device. Import a local copy from Preview.');
    expect(pasteMessage({ dropped: [{ kind: 'remote-media', count: 1 }], remoteImages: 0 })).toBe('Pasted. Removed 1 remote image or video.');
  });
});

describe('paste in a rich editor', () => {
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, navigator: window.navigator, getSelection: () => window.getSelection() });

  async function editor(markdown: string, conversions?: ConversionService, analysis?: AnalysisService) {
    const { EditorView } = await import('prosemirror-view');
    const pasted: PasteSummary[] = [];
    const plugins = richPlugins({ undo() {}, redo() {}, openLink() {}, pasted: (s) => pasted.push(s), conversions: () => conversions, analysis: () => analysis });
    const host = window.document.createElement('div');
    window.document.body.append(host);
    let kind = '';
    const view = new EditorView(host as unknown as HTMLElement, {
      state: EditorState.create({ doc: parseMarkdown(markdown), plugins }),
      dispatchTransaction(tr) {
        if (tr.docChanged) kind = editKind(tr);
        view.updateState(view.state.apply(tr));
      },
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
    const paste = (types: Record<string, string>, init: { shiftKey?: boolean } = {}) => {
      if (init.shiftKey) view.dom.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'v', metaKey: true, shiftKey: true }) as unknown as Event);
      const event = new window.Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => types[type] ?? '', types: Object.keys(types) } });
      view.dom.dispatchEvent(event);
    };
    return { view, pasted, paste, kind: () => kind, markdown: () => serializeMarkdown(view.state.doc) };
  }

  test('HTML is converted by the host and the paste is its own undo step', async () => {
    const { service } = converter('**loud** words\n', [{ kind: 'active-content', count: 1 }]);
    const e = await editor('Start.\n', service);
    e.paste({ 'text/html': '<b>loud</b> words<script>x()</script>', 'text/plain': 'loud words' });
    expect(e.markdown()).toBe('Start.**loud** words\n');
    expect(e.kind()).toBe('paste');
    expect(e.pasted).toEqual([{ dropped: [{ kind: 'active-content', count: 1 }], remoteImages: 0 }]);
  });

  test('a long article is read off the page and lands at the caret when ready', async () => {
    const article = `${'Long paragraph of the article. '.repeat(40)}\n\n`.repeat(20);
    const { service } = converter(article);
    let answer: () => void = () => {};
    const analysis: AnalysisService = {
      analyze: (markdown) => new Promise((resolve) => (answer = () => resolve(analyzeSource(markdown)))),
    };
    const e = await editor('Start.\n', service, analysis);
    e.paste({ 'text/html': '<p>long</p>', 'text/plain': 'long' });
    expect(e.markdown()).toBe('Start.\n');
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(e.markdown().startsWith('Start.Long paragraph')).toBe(true);
    expect(e.kind()).toBe('paste');
  });

  test('plain-text paste ignores the HTML', async () => {
    const { service, seen } = converter('**loud**\n');
    const e = await editor('Start.\n', service);
    e.paste({ 'text/html': '<b>loud</b>', 'text/plain': 'loud' }, { shiftKey: true });
    expect(seen).toEqual([]);
    expect(e.markdown()).toBe('Start.loud\n');
  });

  test('inside a code block HTML is pasted as text', async () => {
    const { service, seen } = converter('**x**\n');
    const e = await editor('```\ncode\n```\n', service);
    e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.view.state.doc, 3)));
    e.paste({ 'text/html': '<b>x</b>', 'text/plain': 'x' });
    expect(seen).toEqual([]);
  });

  test('an input rule is a structure step of its own', async () => {
    const e = await editor('');
    const { view } = e;
    view.dispatch(view.state.tr.insertText('#', 1));
    const at = view.state.selection.from;
    const handled = view.someProp('handleTextInput', (handle) => handle(view, at, at, ' ', () => view.state.tr.insertText(' ', at, at)));
    expect(handled).toBe(true);
    expect(e.kind()).toBe('structure');
    expect(view.state.selection.$from.parent.type.name).toBe('heading');
  });

  test('without a host converter, unsafe links, remote and data: images are dropped', async () => {
    const e = await editor('Start.\n');
    e.paste({
      'text/html': '<p>Hi <a href="javascript:alert(1)">there</a><img src="https://example.com/x.png" alt="far"><img src="data:image/svg+xml,%3Csvg%20onload=%22alert(1)%22/%3E" alt="svg"></p>',
      'text/plain': 'Hi there',
    });
    expect(e.markdown()).not.toContain('javascript');
    expect(e.markdown()).not.toContain('example.com');
    expect(e.markdown()).not.toContain('data:');
    expect(e.pasted).toEqual([{ dropped: [{ kind: 'unsafe-link', count: 1 }, { kind: 'remote-media', count: 2 }], remoteImages: 0 }]);
  });

  test('pasted Markdown text arrives formatted, as one paste step', async () => {
    const e = await editor('Start.\n');
    e.paste({ 'text/plain': '## Notes\n\n- one **bold** item\n- two\n\n> quoted\n' });
    expect(e.markdown()).toBe('Start.\n\n## Notes\n\n- one **bold** item\n- two\n\n> quoted\n');
    expect(e.kind()).toBe('paste');
  });

  test('Shift with paste keeps Markdown as literal text', async () => {
    const e = await editor('Start.\n');
    e.paste({ 'text/plain': '**not bold**' }, { shiftKey: true });
    expect(e.markdown()).not.toContain('**not bold**');
  });

  test('a web address pasted over selected text links that text', async () => {
    const e = await editor('Read the river notes.\n');
    e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.view.state.doc, 10, 21)));
    e.paste({ 'text/plain': ' https://example.com/river \n' });
    expect(e.markdown()).toBe('Read the [river notes](https://example.com/river).\n');
    expect(e.kind()).toBe('paste');
  });

  test('an address the dialect refuses is pasted as text, not as a link', async () => {
    const e = await editor('Read the notes.\n');
    e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.view.state.doc, 10, 15)));
    e.paste({ 'text/plain': 'javascript:alert(1)' });
    expect(e.markdown()).not.toContain('](');
  });
});

describe('Markdown typed as shortcuts', () => {
  /** Types `text` one character at a time through the input rules, as a keyboard does; `\n` is Enter. */
  let last: import('prosemirror-view').EditorView | null = null;
  async function typed(text: string) {
    const { EditorView } = await import('prosemirror-view');
    const plugins = richPlugins({ undo() {}, redo() {}, openLink() {}, pasted() {}, conversions: () => undefined });
    const host = (globalThis as unknown as { document: Document }).document.createElement('div');
    const view = new EditorView(host, { state: EditorState.create({ doc: parseMarkdown(''), plugins }) });
    for (const char of text) {
      if (char === '\n') {
        const event = new (globalThis as unknown as { window: { KeyboardEvent: typeof KeyboardEvent } }).window.KeyboardEvent('keydown', { key: 'Enter' });
        view.someProp('handleKeyDown', (handle) => handle(view, event));
        continue;
      }
      const at = view.state.selection.from;
      const handled = view.someProp('handleTextInput', (handle) => handle(view, at, at, char, () => view.state.tr.insertText(char, at, at)));
      if (!handled) view.dispatch(view.state.tr.insertText(char, at, at));
    }
    last = view;
    return serializeMarkdown(view.state.doc);
  }

  test('a line of three dashes becomes a rule on Enter, with the caret in one new empty paragraph', async () => {
    expect(await typed('Before\n---\nAfter')).toBe('Before\n\n***\n\nAfter\n');
    const doc = last!.state.doc;
    expect([doc.childCount, doc.child(1).type.name, doc.child(2).textContent]).toEqual([3, 'horizontal_rule', 'After']);
  });

  test('dashes are not a rule until Enter, and stay text inside a sentence', async () => {
    await typed('---');
    expect(last!.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(await typed('a --- b\n')).not.toContain('***');
  });

  test('**text** becomes bold and the text after it is not', async () => {
    expect(await typed('a **loud** word')).toBe('a **loud** word\n');
    expect(await typed('**x**y')).toBe('**x**y\n');
  });

  test('*text* and _text_ become italic, backticks become code', async () => {
    expect(await typed('an *aside* here')).toBe('an *aside* here\n');
    expect(await typed('an _aside_ here')).toBe('an *aside* here\n');
    expect(await typed('run `ls` now')).toBe('run `ls` now\n');
  });

  test('a lone marker or a spaced one stays as text', async () => {
    expect(await typed('2 * 3 * 4')).not.toContain('*3*');
    expect(await typed('2 * 3 * 4')).toContain('3');
    expect(await typed('snake_case_name')).not.toMatch(/(^|[^\\])\*/);
  });
});

describe('importing a Markdown file', () => {
  test('keeps the bytes, takes the first heading as title, and lists findings before conversion', () => {
    const text = '﻿# Field notes\r\n\r\nA <mark>mark</mark> and ~~old~~.\r\n\r\n![far](https://example.com/x.png)\r\n';
    const imported = readMarkdownImport(text, 'notes.md');
    expect(imported.title).toBe('Field notes');
    expect(imported.markdown).toBe(text.slice(1));
    expect(imported.findings.map((f) => f.kind)).toEqual(['raw-html', 'raw-html', 'strikethrough']);
    expect(imported.remoteImages).toBe(1);
  });

  test('without a heading the file name is the title', () => {
    expect(readMarkdownImport('Just text.\n', 'Valley Notes.markdown').title).toBe('Valley Notes');
  });
});

describe('an image not on this device can be replaced by a local copy', () => {
  test('the image source points at the asset and keeps its alt text', () => {
    const markdown = 'See ![a [far] hill](https://example.com/x.png) here.\n';
    const from = markdown.indexOf('!');
    const to = markdown.indexOf(' here');
    const range = { from, to, start: { line: 1, column: from + 1 }, end: { line: 1, column: to + 1 } };
    const replaced = replaceImage(markdown, range, { src: `asset:${HASH}`, alt: '' });
    expect(replaced).toBe(`See ![a \\[far\\] hill](asset:${HASH}) here.\n`);
    expect(remoteImages(replaced)).toBe(0);
  });
});

describe('edits are classified for undo', () => {
  const state = EditorState.create({ doc: parseMarkdown('Hello.\n') });
  test.each([
    ['a paste', state.tr.insertText('x').setMeta('paste', true), 'paste'],
    ['a drop', state.tr.insertText('x').setMeta('uiEvent', 'drop'), 'paste'],
    ['a cut', state.tr.delete(1, 2).setMeta('uiEvent', 'cut'), 'structure'],
    ['a toolbar format', state.tr.insertText('x').setMeta(EDIT_KIND, 'format'), 'format'],
    ['a list change', state.tr.insertText('x').setMeta(EDIT_KIND, 'structure'), 'structure'],
    ['typing', state.tr.insertText('x'), 'typing'],
  ] as const)('%s', (_name, tr, kind) => expect(editKind(tr)).toBe(kind));
});

// F3/F4 against the production conversions Studio injects, not a fake.
describe('the real conversions from @manifest/content', () => {
  const real: ConversionService = { htmlToMarkdown, keepAsLiteral };
  test.each([
    ['a table', '<table><tr><th>A</th><th>B</th></tr><tr><td>one</td><td><b>two</b></td></tr></table>', 'table-layout'],
    ['script and style', '<p>A<script>x()</script><style>p{}</style>B</p>', 'active-content'],
    ['a form', '<form><input value="x"><button>Go</button></form>', 'form-control'],
    ['an embed', '<iframe src="https://example.com"></iframe><p>x</p>', 'active-content'],
    ['a remote image', '<p>Before<img src="http://127.0.0.1:4592/remote.png" alt="remote">After</p>', 'remote-media'],
  ])('pasting %s reports what was removed', (_name, html, kind) => {
    const { slice, summary } = pasteFromHtml(html, real);
    expect(summary.dropped.map((item) => item.kind)).toContain(kind as DroppedKind);
    let images = 0;
    slice.content.descendants((node) => void (node.type === schema.nodes.image && images++));
    expect(images).toBe(0);
  });

  test.each([['math', '$$ math $$\n', '<p>$$ math $$</p>'], ['raw HTML', 'x <!-- comment --> y\n', '<p>x &lt;!-- comment --&gt; y</p>']])('keep as text turns %s into literal text', (_name, source, html) => {
    const finding = findUnsupportedSyntax(source)[0]!;
    const kept = real.keepAsLiteral(source, finding.diagnostic);
    expect(findUnsupportedSyntax(kept)).toEqual([]);
    expect(compileMarkdown(kept, [])).toMatchObject({ ok: true, html });
  });
});
