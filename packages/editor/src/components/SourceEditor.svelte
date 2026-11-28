<script lang="ts">
  import { untrack } from 'svelte';
  import { selectionIn } from '../markdown/caret';
  import { readSourceSelection, writeSourceSelection } from '../source/selection';
  import { applyShownEdit, shownText } from '../source/splice';
  import { type EditKind, type EditorSelection, editKindForInput } from '../state/history';
  import { fitHeight } from './dom';
  import { isMod } from './keys';

  interface Props {
    markdown: string;
    restore: { version: number; selection: EditorSelection | null };
    resume: EditorSelection | null;
    onLeave: (selection: EditorSelection) => void;
    onEdit: (markdown: string, before: EditorSelection, kind: EditKind) => void;
    onUndo: () => void;
    onRedo: () => void;
    onOpenLink: () => void;
    /** ArrowUp at the very start of the text: the caret belongs in the title. */
    onExitTop: () => void;
  }

  let { markdown, restore, resume, onLeave, onEdit, onUndo, onRedo, onOpenLink, onExitTop }: Props = $props();

  let textarea: HTMLTextAreaElement;
  let before: { shown: string; selection: EditorSelection } | null = null;

  const selectionNow = (): EditorSelection => (textarea ? readSourceSelection(textarea) : { mode: 'source', anchor: 0, head: 0 });

  const grow = () => fitHeight(textarea, 2);

  function load(source: string, selection: EditorSelection | null) {
    textarea.value = shownText(source);
    // A caret left in Write maps to the same text here.
    const mapped = selection ? selectionIn(source, selection, 'source') : null;
    if (mapped) writeSourceSelection(textarea, mapped);
    grow();
  }

  /** Replaces a range as one undo step, for shortcuts and inserted images. */
  export function replace(from: number, to: number, text: string, select: [number, number], kind: EditKind): void {
    const selection = selectionNow();
    const shown = textarea.value;
    textarea.value = shown.slice(0, from) + text + shown.slice(to);
    textarea.setSelectionRange(select[0], select[1]);
    textarea.focus();
    grow();
    onEdit(applyShownEdit(markdown, shown, textarea.value), selection, kind);
  }

  export function insert(text: string): void {
    const { selectionStart: from, selectionEnd: to } = textarea;
    replace(from, to, text, [from + text.length, from + text.length], 'structure');
  }

  export function selection(): EditorSelection {
    return selectionNow();
  }

  export function focus(): void {
    textarea.focus();
  }

  export function focusStart(): void {
    textarea.focus();
    textarea.setSelectionRange(0, 0);
  }

  export function element(): HTMLElement {
    return textarea;
  }

  /** Inserts `block` (an image line) at the caret as a paragraph of its own: one blank line before and after it. */
  export function insertBlock(block: string): void {
    const before = textarea.value.slice(0, textarea.selectionStart);
    const after = textarea.value.slice(textarea.selectionEnd);
    const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trail = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    insert(`${lead}${block}${trail}`);
  }

  /** The selected text, for a link made from it. */
  export function selectedText(): string {
    return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
  }

  export function select(from: number, to: number): void {
    textarea.focus();
    textarea.setSelectionRange(from, to);
  }

  function wrap(open: string, close = open) {
    const { selectionStart: from, selectionEnd: to, value } = textarea;
    replace(from, to, open + value.slice(from, to) + close, [from + open.length, to + open.length], 'format');
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' && !event.shiftKey && textarea.selectionStart === 0 && textarea.selectionEnd === 0) {
      event.preventDefault();
      onExitTop();
      return;
    }
    if (!isMod(event) || event.altKey) return;
    const key = event.key.toLowerCase();
    const actions: Record<string, () => void> = {
      z: event.shiftKey ? onRedo : onUndo,
      y: onRedo,
      b: () => wrap('**'),
      i: () => wrap('*'),
      e: () => wrap('`'),
      k: onOpenLink,
    };
    const action = actions[key];
    if (!action || (event.shiftKey && key !== 'z')) return;
    event.preventDefault();
    action();
  }

  function onbeforeinput(event: InputEvent) {
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      (event.inputType === 'historyUndo' ? onUndo : onRedo)();
      return;
    }
    before = { shown: textarea.value, selection: selectionNow() };
  }

  function oninput(event: Event) {
    const type = (event as InputEvent).inputType ?? '';
    const kind = editKindForInput(type);
    const previous = before ?? { shown: shownText(markdown), selection: selectionNow() };
    before = null;
    grow();
    // Only the edited range changes; the rest of the source keeps its bytes (MP-ARC-014).
    onEdit(applyShownEdit(markdown, previous.shown, textarea.value), previous.selection, kind);
  }

  $effect(() => {
    untrack(() => load(markdown, resume));
    const observer = new ResizeObserver(() => grow());
    observer.observe(textarea);
    return () => {
      onLeave(selectionNow());
      observer.disconnect();
    };
  });

  let applied = untrack(() => restore.version);
  $effect(() => {
    const { version, selection: target } = restore;
    if (version === applied) return;
    applied = version;
    load(untrack(() => markdown), target);
  });
</script>

<textarea
  bind:this={textarea}
  id="mp-source"
  class="mp-source-field"
  aria-label="Markdown"
  spellcheck="true"
  autocapitalize="sentences"
  autocomplete="off"
  {onkeydown}
  {onbeforeinput}
  {oninput}
></textarea>
