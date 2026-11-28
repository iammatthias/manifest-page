<script lang="ts">
  import { type Command, EditorState, NodeSelection, Selection, TextSelection } from 'prosemirror-state';
  import { editorSelectionOf, selectionInDoc } from '../rich/selection';
  import { EditorView } from 'prosemirror-view';
  import 'prosemirror-view/style/prosemirror.css';
  import { untrack } from 'svelte';
  import { parseMarkdown, serializeMarkdown } from '../markdown/adapter';
  import { selectionIn } from '../markdown/caret';
  import { type ToolbarState, toolbarState } from '../rich/commands';
  import { beginImage as showPending, beginReplace as showReplacing, endProgress, imageFiles, imageProgress, imageView, placeImage, progressAt, type ImageActions } from '../rich/image-view';
  import { EDIT_KIND, type PasteSummary, editKind, heldSelection, richPlugins } from '../rich/plugins';
  import type { AnalysisService, AssetResolver, ConversionService, InsertedImage } from '../services';
  import type { EditKind, EditorSelection } from '../state/history';

  interface Props {
    markdown: string;
    restore: { version: number; selection: EditorSelection | null };
    /** Where the caret was when the writer last left this mode over the same text. */
    resume: EditorSelection | null;
    onLeave: (selection: EditorSelection) => void;
    assets: AssetResolver;
    /** Replace on a selected image; null when the host adds no images. */
    imageActions: ImageActions | null;
    /** Image files dropped on the text or pasted, and where they go (null: the selection). */
    onImageFiles?: ((files: File[], at: number | null) => void) | undefined;
    onEdit: (markdown: string, before: EditorSelection, kind: EditKind) => void;
    onTools: (tools: ToolbarState) => void;
    onUndo: () => void;
    onRedo: () => void;
    onOpenLink: () => void;
    onPasted: (summary: PasteSummary) => void;
    conversions?: ConversionService | undefined;
    /** Reads long pasted text off the page thread. */
    analysis?: AnalysisService | undefined;
    /** Space the floating controls cover at each edge, so typing keeps the caret clear of them. */
    scrollEdges: { top: number; bottom: number; left: number; right: number };
    /** ArrowUp or Backspace at the very start of the text: the caret belongs in the title. */
    onExitTop: () => void;
  }

  let { markdown, restore, resume, onLeave, assets, imageActions, onImageFiles, onEdit, onTools, onUndo, onRedo, onOpenLink, onPasted, conversions, analysis, scrollEdges, onExitTop }: Props = $props();

  let host: HTMLDivElement;
  let view: EditorView | undefined;
  const plugins = [imageFiles((files, at) => onImageFiles?.(files, at)), imageProgress, ...richPlugins({
    undo: () => onUndo(),
    redo: () => onRedo(),
    openLink: () => onOpenLink(),
    pasted: (summary) => onPasted(summary),
    conversions: () => conversions,
    analysis: () => analysis,
  })];

  function stateFor(source: string, selection: EditorSelection | null): EditorState {
    const doc = parseMarkdown(source);
    // A caret left in Markdown source maps to the same text here.
    const mapped = selection ? selectionIn(source, selection, 'write') : null;
    return EditorState.create({ doc, selection: selectionInDoc(doc, mapped), plugins });
  }

  const selectionOf = (state: EditorState): EditorSelection => editorSelectionOf(state.selection);

  /** Runs a toolbar command as one undo step and returns focus to the text. */
  export function run(command: Command, kind: EditKind): void {
    if (!view) return;
    command(view.state, (tr) => view!.dispatch(tr.setMeta(EDIT_KIND, kind)), view);
    view.focus();
  }

  export function selection(): EditorSelection {
    return view ? selectionOf(view.state) : { mode: 'write', anchor: 0, head: 0 };
  }

  export function focus(): void {
    view?.focus();
  }

  /** Puts the caret at the start of the text, as Enter in the title does. */
  export function focusStart(): void {
    if (!view) return;
    view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)).scrollIntoView());
    view.focus();
  }

  /** Selects a range given as offsets into the shown Markdown (as a compiler finding names it). */
  export function selectShown(source: string, from: number, to: number): void {
    if (!view) return;
    const mapped = selectionIn(source, { mode: 'source', anchor: from, head: to }, 'write');
    const size = view.state.doc.content.size;
    const clamp = (position: number) => Math.max(0, Math.min(position, size));
    const selection = TextSelection.between(view.state.doc.resolve(clamp(mapped.anchor)), view.state.doc.resolve(clamp(mapped.head)));
    view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
    view.focus();
  }

  /** Keeps the current selection visibly marked while focus is in another field (true), or clears it. */
  export function hold(on: boolean): void {
    if (view) view.dispatch(view.state.tr.setMeta(heldSelection, on ? 'hold' : 'release'));
  }

  // ---- Images being made ----

  /** Shows where a new image will sit, at `at` or the selection; returns its id. */
  export function beginImage(at: number | null, ratio: number | null): number | null {
    return view ? showPending(view, at ?? view.state.selection.from, ratio) : null;
  }

  /** Ends the progress `id`: places the image there (or at the selection, if an undo dropped the place), or nothing when refused. */
  export function finishImage(id: number | null, image: InsertedImage | null): void {
    if (!view) return;
    const at = id === null ? null : progressAt(view.state, id);
    const tr = id === null ? view.state.tr : endProgress(view.state, id);
    if (image) placeImage(tr, at ?? tr.selection.from, image).setMeta(EDIT_KIND, 'structure').scrollIntoView();
    const focused = view.hasFocus() || document.activeElement === document.body;
    view.dispatch(tr);
    if (image && focused) view.focus();
  }

  /** The position of the image `src`: the selected one, else the first. */
  function imageAt(src: string): number | null {
    if (!view) return null;
    const { selection, doc } = view.state;
    if (selection instanceof NodeSelection && selection.node.attrs['src'] === src) return selection.from;
    let found: number | null = null;
    doc.descendants((node, pos) => {
      if (found === null && node.type.name === 'image' && node.attrs['src'] === src) found = pos;
      return found === null;
    });
    return found;
  }

  /** Marks the image `src` as being replaced; returns the id. */
  export function beginReplace(src: string): number | null {
    const pos = imageAt(src);
    return view && pos !== null ? showReplacing(view, pos) : null;
  }

  /** Ends a replace: the image `src` shows `image` from now on, keeping its description. */
  export function finishReplace(id: number | null, src: string, image: InsertedImage | null): void {
    if (!view) return;
    const at = (id === null ? null : progressAt(view.state, id)) ?? imageAt(src);
    const tr = id === null ? view.state.tr : endProgress(view.state, id);
    const node = at === null ? null : tr.doc.nodeAt(at);
    if (image && at !== null && node?.type.name === 'image') tr.setNodeMarkup(at, undefined, { ...node.attrs, src: image.src }).setMeta(EDIT_KIND, 'structure');
    view.dispatch(tr);
  }

  /** Puts the caret in the first image description still empty. False when there is none. */
  export function describe(): boolean {
    const field = view?.dom.querySelector<HTMLInputElement>('.mp-image-undescribed .mp-image-alt');
    if (!field) return false;
    field.scrollIntoView({ block: 'center' });
    field.focus();
    return true;
  }

  /** The text's DOM, so the page can watch it for typing. */
  export function element(): HTMLElement | undefined {
    return view?.dom;
  }

  $effect(() => {
    const initial = untrack(() => stateFor(markdown, resume));
    const editor = new EditorView(host, {
      state: initial,
      nodeViews: { image: imageView(assets, imageActions) },
      // Read at each scroll: the edges measure the floating controls live (see obscuredEdges).
      scrollMargin: untrack(() => scrollEdges),
      scrollThreshold: untrack(() => scrollEdges),
      attributes: {
        class: 'mp-prose',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Text',
        spellcheck: 'true',
      },
      handleKeyDown(current, event) {
        const { selection } = current.state;
        const atStart = selection.empty && selection.from === Selection.atStart(current.state.doc).from;
        if (!atStart || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return false;
        if (event.key !== 'ArrowUp' && !(event.key === 'Backspace' && current.state.doc.textContent === '')) return false;
        event.preventDefault();
        onExitTop();
        return true;
      },
      dispatchTransaction(tr) {
        const before = editor.state;
        const next = before.apply(tr);
        editor.updateState(next);
        // Only a transaction that changed the document rewrites the source (MP-ARC-014).
        if (tr.docChanged) onEdit(serializeMarkdown(next.doc), selectionOf(before), editKind(tr));
        onTools(toolbarState(next));
      },
    });
    view = editor;
    onTools(toolbarState(initial));
    return () => {
      onLeave(selectionOf(editor.state));
      editor.destroy();
      view = undefined;
    };
  });

  // Undo, redo or a conflict reload changed the document from outside: rebuild from Markdown.
  let applied = untrack(() => restore.version);
  $effect(() => {
    const { version, selection: target } = restore;
    if (version === applied || !view) return;
    applied = version;
    const next = stateFor(untrack(() => markdown), target);
    view.updateState(next);
    onTools(toolbarState(next));
  });
</script>

<div class="mp-rich" bind:this={host}></div>
