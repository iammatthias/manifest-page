import { lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import type { MarkType, Node, NodeType } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import type { Command, EditorState } from 'prosemirror-state';
import { type BlockType, isAllowedHref, schema } from '../markdown/schema';
import type { InsertedImage } from '../services';

const { nodes, marks } = schema;

export type MarkTool = 'bold' | 'italic' | 'code';
export type WrapTool = 'quote' | 'bulletList' | 'orderedList';

const MARKS: Record<MarkTool, MarkType> = { bold: marks.strong, italic: marks.em, code: marks.code };

export interface ToolState {
  active: boolean;
  enabled: boolean;
}

/** What the formatting toolbar shows for the current selection (MP-EDT-004). */
export interface ToolbarState {
  blockType: BlockType | null;
  bold: ToolState;
  italic: ToolState;
  code: ToolState;
  quote: ToolState;
  bulletList: ToolState;
  orderedList: ToolState;
  link: ToolState & { href: string | null };
  image: ToolState;
}

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

function ancestor(state: EditorState, type: NodeType): { node: Node; depth: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type === type) return { node, depth };
  }
  return null;
}

/** The innermost list around the selection, which list buttons act on. */
function innermostList(state: EditorState): NodeType | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const type = $from.node(depth).type;
    if (type === nodes.bullet_list || type === nodes.ordered_list) return type;
  }
  return null;
}

export function blockTypeOf(state: EditorState): BlockType | null {
  const { $from, $to } = state.selection;
  if (!$from.sameParent($to)) return null;
  const parent = $from.parent;
  if (parent.type === nodes.heading) return { kind: 'heading', level: parent.attrs['level'] };
  if (parent.type === nodes.code_block) return { kind: 'code_block' };
  if (parent.type === nodes.paragraph) return { kind: 'paragraph' };
  return null;
}

export function setBlock(type: BlockType): Command {
  switch (type.kind) {
    case 'paragraph':
      return setBlockType(nodes.paragraph);
    case 'heading':
      return setBlockType(nodes.heading, { level: type.level });
    case 'code_block':
      return setBlockType(nodes.code_block);
  }
}

export const toggleTool = (tool: MarkTool): Command => toggleMark(MARKS[tool]);

const toggleQuote: Command = (state, dispatch) =>
  ancestor(state, nodes.blockquote) ? lift(state, dispatch) : wrapIn(nodes.blockquote)(state, dispatch);

function toggleList(type: NodeType): Command {
  return (state, dispatch) => {
    const current = innermostList(state);
    if (current === type) return liftListItem(nodes.list_item)(state, dispatch);
    if (current) {
      // Switching kind keeps the items and changes the innermost list's type.
      const { $from } = state.selection;
      for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type !== current) continue;
        if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(depth), type, { tight: $from.node(depth).attrs['tight'] }));
        return true;
      }
    }
    return wrapInList(type)(state, dispatch);
  };
}

export const wrapCommands: Record<WrapTool, Command> = {
  quote: toggleQuote,
  bulletList: toggleList(nodes.bullet_list),
  orderedList: toggleList(nodes.ordered_list),
};

/** The link mark touching a cursor, including one that starts right after it. */
function linkAtCursor(state: EditorState) {
  const { $from } = state.selection;
  return marks.link.isInSet($from.marks()) ?? marks.link.isInSet($from.nodeAfter?.marks ?? []) ?? null;
}

/** The extent of the link at the cursor, or the selection itself. */
function linkRange(state: EditorState): { from: number; to: number } {
  const { from, to, empty, $from } = state.selection;
  const link = empty ? linkAtCursor(state) : null;
  if (!link) return { from, to };
  const base = $from.start();
  let run: number | null = null;
  let found = { from, to };
  $from.parent.forEach((child, offset) => {
    const start = base + offset;
    const end = start + child.nodeSize;
    if (!link.isInSet(child.marks)) return void (run = null);
    run ??= start;
    if (found.from === run || (run <= from && from <= end)) found = { from: run, to: end };
  });
  return found;
}

/** Links an address the dialect allows. With an empty selection outside a link, inserts the address as text. */
export function setLink(href: string): Command {
  return (state, dispatch) => {
    if (!isAllowedHref(href) || blockTypeOf(state)?.kind === 'code_block') return false;
    if (dispatch) {
      const { from, to } = linkRange(state);
      const mark = marks.link.create({ href });
      const tr = state.tr;
      if (from === to) tr.insertText(href, from).addMark(from, from + href.length, mark);
      else tr.removeMark(from, to, marks.link).addMark(from, to, mark);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export const removeLink: Command = (state, dispatch) => {
  const { from, to } = linkRange(state);
  if (!state.doc.rangeHasMark(from, to, marks.link) && !linkAtCursor(state)) return false;
  if (dispatch) dispatch(state.tr.removeMark(from, to, marks.link));
  return true;
};

export function insertImage(image: InsertedImage): Command {
  return (state, dispatch) => {
    if (!image.src.startsWith('asset:') || blockTypeOf(state)?.kind === 'code_block') return false;
    if (dispatch) dispatch(state.tr.replaceSelectionWith(nodes.image.create({ src: image.src, alt: image.alt })).scrollIntoView());
    return true;
  };
}

/** Replaces the current block with a thematic break and a new empty paragraph after it. */
export const insertRule: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return false;
  if (dispatch) {
    const tr = state.tr.replaceSelectionWith(nodes.horizontal_rule.create());
    dispatch(tr.scrollIntoView());
  }
  return true;
};

export function toolbarState(state: EditorState): ToolbarState {
  const tool = (command: Command, active: boolean): ToolState => ({ active, enabled: command(state) });
  const list = innermostList(state);
  const link = linkAtCursor(state);
  return {
    blockType: blockTypeOf(state),
    bold: tool(toggleTool('bold'), markActive(state, marks.strong)),
    italic: tool(toggleTool('italic'), markActive(state, marks.em)),
    code: tool(toggleTool('code'), markActive(state, marks.code)),
    quote: tool(toggleQuote, !!ancestor(state, nodes.blockquote)),
    bulletList: tool(wrapCommands.bulletList, list === nodes.bullet_list),
    orderedList: tool(wrapCommands.orderedList, list === nodes.ordered_list),
    link: { active: !!link || markActive(state, marks.link), enabled: setLink('https://a.example')(state), href: link?.attrs['href'] ?? null },
    image: { active: false, enabled: insertImage({ src: 'asset:x', alt: '' })(state) },
  };
}
