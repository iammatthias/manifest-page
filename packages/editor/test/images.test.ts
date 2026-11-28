// The image node in Writing: alt text edited in place, files dropped or pasted, and the Markdown
// each makes. happy-dom stands in for the page; tests/e2e/images.ts drives the real editor.
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { beginImage, DESCRIBE, endProgress, imageFiles, imageProgress, imageView, placeImage, progressAt, removeImageAt } from '../src/rich/image-view';
import { EDIT_KIND } from '../src/rich/plugins';

const HASH = 'InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0';
const window = new Window();
Object.assign(globalThis, { window, document: window.document, navigator: window.navigator, getSelection: () => window.getSelection() });

const assets = { resolve: (reference: string) => (reference === `asset:${HASH}` ? 'blob:http://studio/1' : undefined) };

function editor(markdown: string, plugins: Plugin[] = []) {
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const kinds: unknown[] = [];
  const view: EditorView = new EditorView(host as unknown as HTMLElement, {
    state: EditorState.create({ doc: parseMarkdown(markdown), plugins }),
    nodeViews: { image: imageView(assets) },
    dispatchTransaction: (tr: Transaction) => (kinds.push(tr.getMeta(EDIT_KIND)), view.updateState(view.state.apply(tr))),
  });
  return { view, host, kinds, markdown: () => serializeMarkdown(view.state.doc) };
}

describe('the image node', () => {
  test('shows the image from its Blob URL with its description in a field under it', () => {
    const { host } = editor(`![Rolling hills](asset:${HASH})\n`);
    const img = host.querySelector('.mp-image img')!;
    const field = host.querySelector('.mp-image input.mp-image-alt') as unknown as HTMLInputElement;
    expect(img.getAttribute('src')).toBe('blob:http://studio/1');
    expect(img.getAttribute('alt')).toBe('Rolling hills');
    expect(field.value).toBe('Rolling hills');
    expect(field.getAttribute('aria-label')).toBe(DESCRIBE);
    expect(host.querySelector('.mp-image-undescribed')).toBeNull();
  });

  test('editing the description changes the Markdown as one formatting edit, its own undo step', () => {
    const { host, kinds, markdown } = editor(`Text\n\n![](asset:${HASH})\n`);
    expect(host.querySelector('.mp-image-undescribed')).not.toBeNull();
    const field = host.querySelector('.mp-image-alt') as unknown as HTMLInputElement;
    field.value = 'Hills [at] dusk';
    field.dispatchEvent(new window.Event('change') as unknown as Event);
    expect(markdown()).toBe(`Text\n\n![Hills \\[at\\] dusk](asset:${HASH})\n`);
    expect(serializeMarkdown(parseMarkdown(markdown()))).toBe(markdown());
    expect(host.querySelector('.mp-image-undescribed')).toBeNull();
    expect(kinds).toEqual(['format']);
  });

  test('an image not on this device says so and is never fetched', () => {
    const other = 'A'.repeat(43);
    const { host } = editor(`![A heron](asset:${other})\n`);
    expect(host.querySelector('img[src]')).toBeNull();
    expect(host.textContent).toBe('Image not on this device: A heron');
  });
});

describe('dropped and pasted image files', () => {
  const file = new window.File(['x'], 'heron.png', { type: 'image/png' }) as unknown as File;
  const clipboard = (files: File[], text: Record<string, string> = {}) => ({ files, getData: (type: string) => text[type] ?? '' });
  const placer = () => {
    const calls: Array<{ files: File[]; at: number | null }> = [];
    return { calls, plugin: imageFiles((files, at) => calls.push({ files, at })) };
  };

  test('a pasted file goes to the host, to be placed at the selection', () => {
    const { calls, plugin } = placer();
    const { view, markdown } = editor('One\n', [plugin]);
    const event = { clipboardData: clipboard([file]), preventDefault() {} } as unknown as ClipboardEvent;
    expect(plugin.props.handlePaste!.call(plugin, view, event, view.state.doc.slice(0))).toBe(true);
    expect(calls).toEqual([{ files: [file], at: null }]);
    expect(markdown()).toBe('One\n');
  });

  test('a paste without files is left to the editor', () => {
    const { plugin } = placer();
    const { view } = editor('One\n', [plugin]);
    const event = { clipboardData: clipboard([]), preventDefault() {} } as unknown as ClipboardEvent;
    expect(plugin.props.handlePaste!.call(plugin, view, event, view.state.doc.slice(0))).toBe(false);
  });

  test('a paste of text that also carries a picture of it is left to the editor', () => {
    const { plugin } = placer();
    const { view } = editor('One\n', [plugin]);
    const event = { clipboardData: clipboard([file], { 'text/plain': 'Quarterly numbers', 'text/html': '<table></table>' }), preventDefault() {} } as unknown as ClipboardEvent;
    expect(plugin.props.handlePaste!.call(plugin, view, event, view.state.doc.slice(0))).toBe(false);
  });
});

describe('placing an image', () => {
  const image = { src: `asset:${HASH}`, alt: '' };
  const placed = (markdown: string, at: (doc: import('prosemirror-model').Node) => number) => {
    const state = EditorState.create({ doc: parseMarkdown(markdown) });
    const tr = placeImage(state.tr, at(state.doc), image);
    const next = state.apply(tr);
    return { markdown: serializeMarkdown(next.doc), caretIn: next.selection.$from.parent.textContent, caretAtStart: next.selection.$from.parentOffset === 0 };
  };

  test('in the middle of a paragraph, it splits it and sits between the halves, the caret after it', () => {
    const result = placed('One two\n', () => 5);
    expect(result.markdown).toBe(`One\n\n![](asset:${HASH})\n\ntwo\n`);
    expect(result.caretIn).toBe('two');
    expect(result.caretAtStart).toBe(true);
  });

  test('at the end of the text, it goes after the last paragraph with a new empty line for the caret', () => {
    const result = placed('One\n', (doc) => doc.content.size - 1);
    expect(result.markdown).toBe(`One\n\n![](asset:${HASH})\n`);
    expect(result.caretIn).toBe('');
  });

  test('an empty paragraph becomes the image', () => {
    const state = EditorState.create({ doc: parseMarkdown('One\n') });
    const withEmpty = state.apply(state.tr.insert(state.doc.content.size, schema.nodes.paragraph.create()));
    const next = withEmpty.apply(placeImage(withEmpty.tr, withEmpty.doc.content.size - 1, image));
    expect(serializeMarkdown(next.doc)).toBe(`One\n\n![](asset:${HASH})\n`);
    expect(next.doc.childCount).toBe(3);
  });

  test('in a code block, it goes after the block', () => {
    const result = placed('```\ncode\n```\n', () => 3);
    expect(result.markdown).toBe(`\`\`\`\ncode\n\`\`\`\n\n![](asset:${HASH})\n`);
  });

  test('removing an image takes its paragraph with it', () => {
    const state = EditorState.create({ doc: parseMarkdown(`One\n\n![](asset:${HASH})\n\nTwo\n`) });
    let pos = -1;
    state.doc.descendants((node, at) => (node.type.name === 'image' && (pos = at), true));
    expect(serializeMarkdown(state.apply(removeImageAt(state.tr, pos)).doc)).toBe('One\n\nTwo\n');
  });
});

describe('progress where the image will sit', () => {
  test('a pending image is a decoration, never in the Markdown, and it follows edits before it', () => {
    const { view, markdown, host } = editor('One\n\nTwo\n', [imageProgress]);
    const id = beginImage(view, 6, 4 / 3);
    expect(host.querySelector('.mp-image-pending')).not.toBeNull();
    expect(markdown()).toBe('One\n\nTwo\n');
    view.dispatch(view.state.tr.insertText('Zero ', 1));
    expect(progressAt(view.state, id)).toBe(11);
    view.dispatch(endProgress(view.state, id));
    expect(progressAt(view.state, id)).toBeNull();
    expect(host.querySelector('.mp-image-pending')).toBeNull();
  });

  test('a selected image offers Replace and Remove, and Remove is one structure edit', () => {
    const replaced: string[] = [];
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const kinds: unknown[] = [];
    const view: EditorView = new EditorView(host as unknown as HTMLElement, {
      state: EditorState.create({ doc: parseMarkdown(`One\n\n![Hills](asset:${HASH})\n`) }),
      nodeViews: { image: imageView(assets, { replace: (src) => replaced.push(src) }) },
      dispatchTransaction: (tr: Transaction) => (kinds.push(tr.getMeta(EDIT_KIND)), view.updateState(view.state.apply(tr))),
    });
    const buttons = [...host.querySelectorAll('.mp-image-tools button')] as unknown as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['Replace', 'Remove']);
    buttons[0]!.click();
    expect(replaced).toEqual([`asset:${HASH}`]);
    buttons[1]!.click();
    expect(serializeMarkdown(view.state.doc)).toBe('One\n');
    expect(kinds).toEqual(['structure']);
  });
});
