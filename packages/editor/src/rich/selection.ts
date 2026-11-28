import type { Node } from 'prosemirror-model';
import { NodeSelection, Selection, TextSelection } from 'prosemirror-state';
import type { EditorSelection } from '../state/history';

/** The editor's record of a ProseMirror selection, for undo history and mode changes. */
export function editorSelectionOf(selection: Selection): EditorSelection {
  const base: EditorSelection = { mode: 'write', anchor: selection.anchor, head: selection.head };
  return selection instanceof NodeSelection ? { ...base, node: true } : base;
}

/**
 * The ProseMirror selection a recorded Write selection stands for in `doc`, clamped to it. A
 * node selection comes back as one when a selectable node still starts there.
 */
export function selectionInDoc(doc: Node, selection: EditorSelection | null): Selection {
  if (!selection) return Selection.atStart(doc);
  const size = doc.content.size;
  const clamp = (position: number) => Math.max(0, Math.min(position, size));
  if (selection.node) {
    const from = clamp(Math.min(selection.anchor, selection.head));
    const node = doc.nodeAt(from);
    if (node && NodeSelection.isSelectable(node) && from + node.nodeSize === clamp(Math.max(selection.anchor, selection.head))) return NodeSelection.create(doc, from);
  }
  return TextSelection.between(doc.resolve(clamp(selection.anchor)), doc.resolve(clamp(selection.head)));
}
