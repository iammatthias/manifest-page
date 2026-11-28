import { baseKeymap, chainCommands, exitCode } from 'prosemirror-commands';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { Fragment, type MarkType, type Node, Slice } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { type Command, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { isAllowedHref, schema } from '../markdown/schema';
import { isPrepared, prepareSource } from '../markdown/analysis';
import { type ConversionSummary, pasteFromConversion, pasteFromMarkdown, withRemoteMedia, withoutRemoteImages } from '../markdown/convert';
import { REMEMBER_LENGTH } from '../markdown/serialize';
import type { AnalysisService, ConversionService } from '../services';
import type { EditKind } from '../state/history';
import { setBlock, setLink, toggleTool, wrapCommands } from './commands';
import { neutralizeStyles } from './paste-html';

const { nodes, marks } = schema;

/** Transaction meta naming the kind of edit, for undo grouping. */
export const EDIT_KIND = 'manifest-edit-kind';

export function tagged(command: Command, kind: EditKind): Command {
  return (state, dispatch, view) => command(state, dispatch && ((tr) => dispatch(tr.setMeta(EDIT_KIND, kind))), view);
}

export type PasteSummary = ConversionSummary;

export interface RichCallbacks {
  undo(): void;
  redo(): void;
  openLink(): void;
  pasted(summary: PasteSummary): void;
  /** The host's converter, read at paste time; absent, the inert clipboard parser below is used. */
  conversions(): ConversionService | undefined;
  /** Reads a long pasted article off the page thread before it is inserted. */
  analysis?(): AnalysisService | undefined;
}

/**
 * Typed Markdown for a mark: `**bold**`, `*italic*` or `_italic_`, and backticks for code. The rule fires
 * on the closing marker, removes the markers and marks the text between them. `lead` is the character
 * before the opening marker, which must not continue the marker (so `**x*` does not become italic).
 */
function markRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const [, lead = '', inner = ''] = match;
    const from = start + lead.length;
    const kept = state.doc.resolve(from).marks();
    // `end` is where the closing marker would go: the doc holds everything in the match but that last character.
    return state.tr.replaceWith(from, end, schema.text(inner, type.create().addToSet(kept))).removeStoredMark(type);
  });
}

const rules = inputRules({
  rules: [
    markRule(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, marks.strong),
    markRule(/(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, marks.em),
    markRule(/(^|[^\w_])_([^_\s](?:[^_]*[^_\s])?)_$/, marks.em),
    markRule(/(^|[^`])`([^`\s](?:[^`]*[^`\s])?)`$/, marks.code),
    textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (match) => ({ level: match[1]!.length })),
    textblockTypeInputRule(/^```$/, nodes.code_block),
    wrappingInputRule(/^\s*>\s$/, nodes.blockquote),
    wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, nodes.ordered_list, (match) => ({ order: +match[1]! })),
  ],
});

/**
 * Keeps a selection visibly marked while focus is elsewhere, as when the link field is open: the
 * text that will be linked stays tinted until the field closes. `hold` marks the current selection;
 * `release` clears it.
 */
export const heldSelection = new PluginKey<DecorationSet>('held-selection');

export const holdSelection = new Plugin<DecorationSet>({
  key: heldSelection,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, held) {
      const meta = tr.getMeta(heldSelection) as 'hold' | 'release' | undefined;
      if (meta === 'release') return DecorationSet.empty;
      if (meta === 'hold') {
        const { from, to } = tr.selection;
        return from === to ? DecorationSet.empty : DecorationSet.create(tr.doc, [Decoration.inline(from, to, { class: 'mp-held-selection' })]);
      }
      return held.map(tr.mapping, tr.doc);
    },
  },
  props: { decorations: (state) => heldSelection.getState(state) },
});

/** Classifies a transaction for undo grouping. */
export function editKind(tr: Transaction): EditKind {
  const explicit = tr.getMeta(EDIT_KIND) as EditKind | undefined;
  if (explicit) return explicit;
  const event = tr.getMeta('uiEvent');
  if (tr.getMeta('paste') || event === 'paste' || event === 'drop') return 'paste';
  if (event === 'cut') return 'structure';
  if (tr.getMeta(rules)) return 'structure';
  return 'typing';
}

/**
 * Without a host converter: drops links the dialect refuses and images that are not local
 * assets (MP-CNT-002), so a remote or `data:` reference never reaches the document.
 */
function cleanFragment(fragment: Fragment, summary: { unsafeLinks: number }): Fragment {
  const out: Node[] = [];
  fragment.forEach((node) => {
    const kept = node.marks.filter((mark) => {
      const ok = mark.type !== marks.link || isAllowedHref(mark.attrs['href']);
      if (!ok) summary.unsafeLinks++;
      return ok;
    });
    out.push(node.isText ? node.mark(kept) : node.copy(cleanFragment(node.content, summary)).mark(kept));
  });
  return Fragment.fromArray(out);
}

/**
 * Enter on a paragraph holding only `---`, `***` or `___` makes a thematic break, with the caret in
 * a new empty paragraph after it. Converting on Enter, not on the third character, leaves a writer
 * free to type a dash run inside a sentence.
 */
export const ruleOnEnter: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== nodes.paragraph || $from.parentOffset !== $from.parent.content.size) return false;
  if (!/^(?:---|\*\*\*|___)$/.test($from.parent.textContent)) return false;
  if (dispatch) {
    const start = $from.before();
    const tr = state.tr.replaceWith(start, $from.after(), [nodes.horizontal_rule.create(), nodes.paragraph.create()]);
    tr.setSelection(TextSelection.create(tr.doc, start + 2));
    dispatch(tr.scrollIntoView().setMeta(EDIT_KIND, 'structure'));
  }
  return true;
};

const hardBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  return true;
});

/**
 * Text outside code never holds a line ending: joining a code block into a paragraph can carry
 * one over, and Markdown would read it as a soft break or drop it. It becomes a hard break, as
 * turning a code block into a paragraph does.
 */
export const noLineEndingsInText = new Plugin({
  appendTransaction(transactions, _old, state) {
    // Only the ranges these transactions changed, so a keystroke never walks the whole document.
    let from = Infinity;
    let to = -Infinity;
    for (const tr of transactions) {
      if (from <= to) {
        from = tr.mapping.map(from, -1);
        to = tr.mapping.map(to, 1);
      }
      tr.mapping.maps.forEach((map, index) => {
        const after = tr.mapping.slice(index + 1);
        map.forEach((_oldStart, _oldEnd, start, end) => {
          from = Math.min(from, after.map(start, -1));
          to = Math.max(to, after.map(end, 1));
        });
      });
    }
    if (from > to) return null;
    // A join moves text into the block around the change, so whole textblocks at either end count.
    const $from = state.doc.resolve(Math.max(0, from));
    const $to = state.doc.resolve(Math.min(state.doc.content.size, to));
    const found: Array<{ from: number; to: number }> = [];
    state.doc.nodesBetween($from.start(), $to.end(), (node, pos, parent) => {
      if (!node.isText || parent?.type.spec.code) return !node.isTextblock || !node.type.spec.code;
      for (const match of node.text!.matchAll(/\r\n?|\n/g)) found.push({ from: pos + match.index, to: pos + match.index + match[0].length });
      return false;
    });
    if (found.length === 0) return null;
    const tr = state.tr;
    for (const { from, to } of found.reverse()) tr.replaceWith(from, to, nodes.hard_break.create(null, null, state.doc.resolve(from).marks()));
    return tr;
  },
});

export function richPlugins(callbacks: RichCallbacks): Plugin[] {
  let plainText = false;
  let fromConverter = false;
  const run = (callback: () => void): Command => () => (callback(), true);
  const blockKeys: Record<string, Command> = { 'Shift-Ctrl-0': tagged(setBlock({ kind: 'paragraph' }), 'format') };
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    blockKeys[`Shift-Ctrl-${level}`] = tagged(setBlock({ kind: 'heading', level }), 'format');
  }
  return [
    rules,
    noLineEndingsInText,
    holdSelection,
    keymap({
      'Mod-z': run(callbacks.undo),
      'Shift-Mod-z': run(callbacks.redo),
      'Mod-y': run(callbacks.redo),
      'Mod-b': tagged(toggleTool('bold'), 'format'),
      'Mod-i': tagged(toggleTool('italic'), 'format'),
      'Mod-e': tagged(toggleTool('code'), 'format'),
      'Mod-k': run(callbacks.openLink),
      'Shift-Ctrl-8': tagged(wrapCommands.bulletList, 'structure'),
      'Shift-Ctrl-9': tagged(wrapCommands.orderedList, 'structure'),
      'Shift-Ctrl-\\': tagged(setBlock({ kind: 'code_block' }), 'format'),
      ...blockKeys,
      'Shift-Enter': hardBreak,
      'Mod-Enter': hardBreak,
      Enter: chainCommands(ruleOnEnter, splitListItem(nodes.list_item)),
      'Mod-[': tagged(liftListItem(nodes.list_item), 'structure'),
      'Mod-]': tagged(sinkListItem(nodes.list_item), 'structure'),
      Backspace: undoInputRule,
    }),
    keymap(baseKeymap),
    new Plugin({
      props: {
        transformPastedHTML: neutralizeStyles,
        transformPasted(slice) {
          if (fromConverter) return slice;
          const summary = { unsafeLinks: 0 };
          const { fragment, discarded } = withoutRemoteImages(cleanFragment(slice.content, summary));
          const dropped = withRemoteMedia(summary.unsafeLinks ? [{ kind: 'unsafe-link', count: summary.unsafeLinks }] : [], discarded);
          if (dropped.length > 0) callbacks.pasted({ dropped, remoteImages: 0 });
          return new Slice(fragment, slice.openStart, slice.openEnd);
        },
        /*
         * Paste, in this order: a web address over selected text links that text (as GitHub does).
         * Clipboard HTML goes through the host's converter. Plain text is read as Markdown, so pasted
         * Markdown arrives formatted. Shift with paste, or a caret in a code block, keeps it all as text.
         */
        handlePaste(view, event) {
          const plain = plainText;
          plainText = false;
          const { selection } = view.state;
          if (plain || selection.$from.parent.type.spec.code) return false;
          const text = event.clipboardData?.getData('text/plain') ?? '';
          const address = text.trim();
          if (!selection.empty && /^\S+$/.test(address) && isAllowedHref(address)) {
            return setLink(address)(view.state, (tr) => view.dispatch(tr.setMeta('paste', true).setMeta(EDIT_KIND, 'paste')));
          }
          const conversions = callbacks.conversions();
          const html = event.clipboardData?.getData('text/html');
          if (html && !conversions) return false;
          if (!html && !text) return false;
          // The Markdown to paste: the host's conversion of clipboard HTML, or the plain text itself.
          const converted = html && conversions ? conversions.htmlToMarkdown(html) : null;
          const markdown = converted ? converted.markdown : text;
          const insert = () => {
            if (view.isDestroyed) return;
            const { slice, summary } = converted ? pasteFromConversion(converted) : pasteFromMarkdown(text);
            fromConverter = true;
            try {
              view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta(EDIT_KIND, 'paste'));
            } finally {
              fromConverter = false;
            }
            if (summary.dropped.length > 0 || summary.remoteImages > 0) callbacks.pasted(summary);
          };
          // A long article is read off the page and lands at the caret when ready.
          const analysis = callbacks.analysis?.();
          if (analysis && markdown.length >= REMEMBER_LENGTH && !isPrepared(markdown)) {
            prepareSource(markdown, analysis, new AbortController().signal).then(insert, () => {});
          } else insert();
          return true;
        },
        handleDOMEvents: {
          keydown(_view, event) {
            plainText = event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v';
            return false;
          },
          // Edit menu and platform gestures arrive as history input events, not key presses.
          beforeinput(_view, event) {
            if (event.inputType === 'historyUndo') callbacks.undo();
            else if (event.inputType === 'historyRedo') callbacks.redo();
            else return false;
            event.preventDefault();
            return true;
          },
        },
      },
    }),
  ];
}
