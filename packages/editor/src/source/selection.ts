import type { EditorSelection } from '../state/history';

/** The parts of a textarea that hold its selection. */
export interface TextSelectionHost {
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: 'forward' | 'backward' | 'none' | null;
  setSelectionRange(start: number, end: number, direction?: 'forward' | 'backward' | 'none'): void;
}

/** A textarea's selection with its direction: a backward one has its head before its anchor. */
export function readSourceSelection(host: TextSelectionHost): EditorSelection {
  const { selectionStart: start, selectionEnd: end } = host;
  return host.selectionDirection === 'backward' ? { mode: 'source', anchor: end, head: start } : { mode: 'source', anchor: start, head: end };
}

/** Puts a recorded source selection back, direction included. */
export function writeSourceSelection(host: TextSelectionHost, selection: EditorSelection): void {
  const { anchor, head } = selection;
  host.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? 'backward' : 'forward');
}
