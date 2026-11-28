// Drives the real rich editor plugins over an EditorState without a DOM: keys go through the
// keymaps, typed text through the input rules, as ProseMirror's view would route them.
import type { Node } from 'prosemirror-model';
import { EditorState, type Plugin, Selection, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { schema } from '../src/markdown/schema';
import { insertImage, setBlock, setLink, toggleTool, wrapCommands } from '../src/rich/commands';
import { richPlugins } from '../src/rich/plugins';
import { HASH, type Random } from './generate';

export const plugins: Plugin[] = richPlugins({
  undo() {},
  redo() {},
  openLink() {},
  pasted() {},
  conversions: () => undefined,
});

/** The parts of EditorView that commands and input rules read. */
export class FakeView {
  composing = false;
  constructor(public state: EditorState) {}
  dispatch = (tr: Transaction) => {
    this.state = this.state.apply(tr);
  };
  endOfTextblock(dir: string, state = this.state) {
    const { $head } = state.selection;
    if (!$head.parent.isTextblock) return false;
    return dir === 'backward' || dir === 'left' || dir === 'up' ? $head.parentOffset === 0 : $head.parentOffset === $head.parent.content.size;
  }
  get view() {
    return this as unknown as EditorView;
  }
}

export function viewOver(doc: Node, selection?: Selection): FakeView {
  return new FakeView(EditorState.create({ doc, selection: selection ?? Selection.atEnd(doc), plugins }));
}

const MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

/** Presses a key with modifiers, through the editor's keymaps. Returns whether anything handled it. */
export function press(view: FakeView, key: string, mods: { shift?: boolean; mod?: boolean; ctrl?: boolean } = {}): boolean {
  const event = {
    key,
    code: '',
    keyCode: 0,
    shiftKey: !!mods.shift,
    metaKey: !!mods.mod && MAC,
    ctrlKey: !!mods.ctrl || (!!mods.mod && !MAC),
    altKey: false,
    preventDefault() {},
  } as unknown as KeyboardEvent;
  for (const plugin of view.state.plugins) {
    if (plugin.props.handleKeyDown?.call(plugin, view.view, event)) return true;
  }
  return false;
}

/** Types text the way the view does: input rules first, then a plain insert. */
export function type(view: FakeView, text: string): void {
  for (const char of text) {
    const { from, to } = view.state.selection;
    const handled = view.state.plugins.some((plugin) => plugin.props.handleTextInput?.call(plugin, view.view, from, to, char, () => view.state.tr));
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

const CHARS = [...'abc xyz ', ' ', ' ', '#', '>', '-', '*', '_', '`', '1', '.', '\\', '[', ']', '(', ')', '!', '|', '~', ':', '$', '<', '&', ' ', '\t', 'é'];

/** One random action a person can take with a keyboard or the toolbar. Returns its name. */
export function randomAction(r: Random, view: FakeView): string {
  const roll = r.int(20);
  const run = (command: (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean) => command(view.state, view.dispatch);
  if (roll < 6) {
    const text = Array.from({ length: 1 + r.int(4) }, () => r.pick(CHARS)).join('');
    type(view, text);
    return `type ${JSON.stringify(text)}`;
  }
  if (roll < 8) return press(view, 'Enter'), 'Enter';
  if (roll < 10) return press(view, 'Enter', { shift: true }), 'Shift-Enter';
  if (roll < 12) return press(view, 'Backspace'), 'Backspace';
  if (roll === 12) return press(view, 'Delete'), 'Delete';
  if (roll === 13) {
    const tool = r.pick(['bold', 'italic', 'code'] as const);
    run(toggleTool(tool));
    return `toggle ${tool}`;
  }
  if (roll === 14) {
    const block = r.pick([{ kind: 'paragraph' }, { kind: 'heading', level: (1 + r.int(6)) as 1 | 2 | 3 | 4 | 5 | 6 }, { kind: 'code_block' }] as const);
    run(setBlock(block));
    return `block ${JSON.stringify(block)}`;
  }
  if (roll === 15) {
    const wrap = r.pick(['quote', 'bulletList', 'orderedList'] as const);
    run(wrapCommands[wrap]);
    return `wrap ${wrap}`;
  }
  if (roll === 16) {
    const key = r.pick(['Mod-[', 'Mod-]', 'Tab']);
    if (key === 'Tab') return press(view, 'Tab'), 'Tab';
    press(view, key.slice(4), { mod: true });
    return key;
  }
  if (roll === 17) {
    // Move the caret, or select a range, somewhere in the document.
    const size = view.state.doc.content.size;
    const a = r.int(size + 1);
    const b = r.chance(0.5) ? a : r.int(size + 1);
    view.dispatch(view.state.tr.setSelection(TextSelection.between(view.state.doc.resolve(a), view.state.doc.resolve(b))));
    return `select ${a}-${b}`;
  }
  if (roll === 18) {
    run(setLink(r.pick(['https://example.com', 'mailto:a@b.example'])));
    return 'link';
  }
  run(insertImage({ src: `asset:${HASH}`, alt: r.pick(['', 'alt', 'a*b']) }));
  return 'image';
}

export { schema };
