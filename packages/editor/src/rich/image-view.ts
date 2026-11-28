import type { Node } from 'prosemirror-model';
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view';
import { schema } from '../markdown/schema';
import type { AssetResolver, ImageChoices, InsertedImage } from '../services';
import { EDIT_KIND } from './plugins';

/** The image's description field: its label and placeholder. */
export const DESCRIBE = 'Describe this image';

/** The image tool's few words. */
export const IMAGE_WORDS = { tool: 'Image', group: 'Image', replace: 'Replace', remove: 'Remove', busy: 'Making the image smaller', fetching: 'Fetching' } as const;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** What a selected image offers: Replace goes through the host; Remove is an edit here. */
export interface ImageActions {
  replace(src: string): void;
  /** The treatments the image can switch to, with their costs (DESIGN.md section 25). */
  choices?(src: string): Promise<ImageChoices | null>;
}

import { CHOICE_GROUP } from './choices-words';
export { CHOICE_GROUP };

/** Deletes the image at `pos`, with its paragraph when the image was all it held. */
export function removeImageAt(tr: Transaction, pos: number): Transaction {
  const $pos = tr.doc.resolve(pos);
  const parent = $pos.parent;
  const alone = parent.type === schema.nodes.paragraph && parent.childCount === 1 && tr.doc.childCount > 1;
  return alone ? tr.delete($pos.before(), $pos.after()) : tr.delete(pos, pos + 1);
}

/**
 * Shows an image from a verified local Blob URL at the column's width, its height reserved from the
 * image's own size, with its alt text editable in place under it. An `asset:` reference is never
 * used as `src`, and a remote or unresolved image shows its alt text instead of being fetched
 * (MP-ARC-015). Changing the description is one undoable edit, so the Markdown
 * (`![alt](asset:<hash>)`) and the draft follow. Selected, it offers Replace and Remove.
 */
export function imageView(assets: AssetResolver, actions: ImageActions | null = null) {
  return (initial: Node, view: EditorView, getPos: () => number | undefined): NodeView => {
    let node = initial;
    const src = String(node.attrs['src']);
    const alt = () => String(node.attrs['alt'] ?? '');
    const url = src.startsWith('asset:') ? assets.resolve(src) : undefined;
    if (!url?.startsWith('blob:')) {
      const placeholder = document.createElement('span');
      placeholder.className = 'image-missing';
      const missing = src.startsWith('asset:') ? `Image not on this device${alt() ? `: ${alt()}` : ''}` : `Remote image, not loaded${alt() ? `: ${alt()}` : ''}`;
      placeholder.textContent = missing;
      // An https image is fetched once by the host, hashed, and becomes a signed address with a placeholder.
      if (src.startsWith('https://') && assets.external) {
        placeholder.textContent = `${IMAGE_WORDS.fetching} · ${hostOf(src)}`;
        void assets.external(src).then((answer) => {
          const pos = getPos();
          // The reason belongs in the page's notice (the host shows it), never in the text the writer reads.
          if ('refused' in answer) placeholder.textContent = missing;
          else if (pos !== undefined && view.state.doc.nodeAt(pos)?.attrs['src'] === src) view.dispatch(view.state.tr.setNodeAttribute(pos, 'src', answer.src).setMeta(EDIT_KIND, 'structure').setMeta('addToHistory', false));
        });
      }
      return { dom: placeholder };
    }

    const figure = document.createElement('span');
    figure.className = 'mp-image';
    figure.contentEditable = 'false';
    // A treated image is drawn by the host's renderer (ink on the plain ground); a photo is an image element.
    const drawn = assets.draw?.(src, alt()) ?? null;
    const img = drawn ?? document.createElement('img');
    const photo = drawn === null;
    if (photo) {
      const image = img as HTMLImageElement;
      image.src = url;
      image.alt = alt();
      // The width and height reserve the image's place before it decodes, so the text never jumps.
      const size = assets.size?.(src);
      if (size) {
        image.width = size.width;
        image.height = size.height;
      }
    }
    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'mp-input mp-image-alt';
    field.maxLength = 2048;
    field.placeholder = DESCRIBE;
    field.setAttribute('aria-label', DESCRIBE);
    for (const [name, value] of Object.entries({ autocomplete: 'off', autocapitalize: 'sentences', spellcheck: 'true', enterkeyhint: 'done' })) field.setAttribute(name, value);
    field.value = alt();
    const mark = () => figure.classList.toggle('mp-image-undescribed', alt().trim() === '');
    mark();
    figure.append(img, field);

    let tools: HTMLElement | null = null;
    if (actions) {
      tools = document.createElement('span');
      tools.className = 'mp-pill mp-image-tools';
      tools.setAttribute('role', 'group');
      tools.setAttribute('aria-label', IMAGE_WORDS.group);
      const button = (label: string, run: () => void) => {
        const b = tools!.appendChild(document.createElement('button'));
        b.type = 'button';
        b.className = 'mp-pill-button';
        b.textContent = label;
        b.addEventListener('mousedown', (event) => event.preventDefault());
        b.addEventListener('click', run);
      };
      button(IMAGE_WORDS.replace, () => actions.replace(String(node.attrs['src'])));
      button(IMAGE_WORDS.remove, () => {
        const pos = getPos();
        if (pos === undefined) return;
        view.dispatch(removeImageAt(view.state.tr, pos).setMeta(EDIT_KIND, 'structure').scrollIntoView());
        view.focus();
      });
      figure.append(tools);
    }

    // The treatment it is drawn in and what it costs, always shown under it: tapping it opens the strip.
    let chip: HTMLButtonElement | null = null;
    if (actions?.choices) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'mp-button mp-treat-chip';
      chip.hidden = true;
      chip.addEventListener('mousedown', (event) => event.preventDefault());
      chip.addEventListener('click', () => {
        const pos = getPos();
        if (pos === undefined) return;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
        view.focus();
      });
      figure.append(chip);
      void actions.choices(src).then((choices) => {
        const chosen = choices?.choices.find((c) => c.selected);
        if (!chosen || !chip) return;
        chip.textContent = `${chosen.label} · ${chosen.size}`;
        chip.setAttribute('aria-label', `${CHOICE_GROUP}: ${chosen.label}, ${chosen.size}`);
        chip.hidden = false;
      });
    }

    // The treatment strip, built the first time the image is selected.
    let strip: HTMLElement | null = null;
    const showChoices = async () => {
      if (strip || !actions?.choices) return;
      strip = document.createElement('span');
      strip.className = 'mp-image-choices';
      figure.append(strip);
      const choices = await actions.choices(src);
      if (!choices || !strip.isConnected) return strip.remove();
      const { fillChoices } = await import('./choices');
      fillChoices(strip, choices, assets, (next) => {
        const pos = getPos();
        if (pos === undefined || next === String(node.attrs['src'])) return;
        // Changing the source makes a new node; select it again so the strip stays open on the new choice.
        const tr = view.state.tr.setNodeAttribute(pos, 'src', next).setMeta(EDIT_KIND, 'structure');
        view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      });
    };

    const commit = () => {
      const pos = getPos();
      if (pos === undefined || field.value === alt()) return;
      view.dispatch(view.state.tr.setNodeAttribute(pos, 'alt', field.value).setMeta(EDIT_KIND, 'format'));
    };
    field.addEventListener('change', commit);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      if (event.key === 'Enter') commit();
      else field.value = alt();
      view.focus();
    });

    return {
      dom: figure,
      // The field and the buttons handle their own events; the editor never sees those keys or mutations.
      stopEvent: (event) =>
        event.target === field || event.target === chip || (event.target instanceof globalThis.Node && ((!!tools && tools.contains(event.target)) || (!!strip && strip.contains(event.target)))),
      ignoreMutation: () => true,
      selectNode() {
        figure.classList.add('ProseMirror-selectednode');
        void showChoices();
      },
      deselectNode() {
        figure.classList.remove('ProseMirror-selectednode');
      },
      update(next) {
        if (next.type !== node.type || next.attrs['src'] !== node.attrs['src']) return false;
        node = next;
        if (photo) (img as HTMLImageElement).alt = alt();
        else img.setAttribute('aria-label', alt());
        if (document.activeElement !== field) field.value = alt();
        mark();
        return true;
      },
    };
  };
}

// ---- Placing a new image ----

/**
 * Puts the image in its own paragraph at `pos`: in place of an empty paragraph, before or after the
 * block when `pos` is at its start or end, else between the two halves of a split block. The caret
 * goes to the start of the block after the image, made when there is none.
 */
export function placeImage(tr: Transaction, pos: number, image: InsertedImage): Transaction {
  const { nodes } = schema;
  const block = nodes.paragraph.create(null, nodes.image.create({ src: image.src, alt: image.alt }));
  let $pos = tr.doc.resolve(Math.max(0, Math.min(pos, tr.doc.content.size)));
  // The spaces around a split go: neither half keeps a dangling one.
  if ($pos.parent.isTextblock && !$pos.parent.type.spec.code) {
    const space = (from: number, to: number) => /^[ \t]$/.test(tr.doc.textBetween(from, to));
    let from = $pos.pos;
    let to = $pos.pos;
    while (from > $pos.start() && space(from - 1, from)) from--;
    while (to < $pos.end() && space(to, to + 1)) to++;
    if (to > from) $pos = tr.delete(from, to).doc.resolve(from);
  }
  let at: number;
  if (!$pos.parent.isTextblock) at = $pos.pos;
  else if ($pos.parent.type.spec.code) at = $pos.after();
  else if ($pos.parent.content.size === 0 && $pos.parent.type === nodes.paragraph) {
    tr.delete($pos.before(), $pos.after());
    at = $pos.before();
  } else if ($pos.parentOffset === 0) at = $pos.before();
  else if ($pos.parentOffset === $pos.parent.content.size) at = $pos.after();
  else {
    tr.split($pos.pos);
    at = $pos.pos + 1;
  }
  tr.insert(at, block);
  const after = at + block.nodeSize;
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, nodes.paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, after + 1));
}

// ---- Progress, where the image will sit ----

type ProgressMeta = { add: { id: number; pos: number; ratio: number | null } } | { replace: { id: number; pos: number } } | { done: number };

const progressKey = new PluginKey<DecorationSet>('image-progress');

function pendingBox(ratio: number | null): HTMLElement {
  const box = document.createElement('span');
  box.className = 'mp-image-pending';
  box.contentEditable = 'false';
  box.setAttribute('aria-hidden', 'true');
  if (ratio) box.style.setProperty('aspect-ratio', String(ratio));
  box.append(document.createElement('span'));
  return box;
}

/**
 * Pictures being made smaller, drawn where each will sit: a quiet box with a moving line for a new
 * one, the same line over an image being replaced. Decorations only, so they are never in the
 * Markdown, the draft or the undo history; a rebuilt state (undo, a reload) simply drops them.
 */
export const imageProgress = new Plugin<DecorationSet>({
  key: progressKey,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, set) {
      let next = set.map(tr.mapping, tr.doc);
      const meta = tr.getMeta(progressKey) as ProgressMeta | undefined;
      if (!meta) return next;
      if ('add' in meta) {
        const { id, pos, ratio } = meta.add;
        next = next.add(tr.doc, [Decoration.widget(pos, () => pendingBox(ratio), { id, side: -1, key: `pending-${id}` })]);
      } else if ('replace' in meta) {
        const { id, pos } = meta.replace;
        next = next.add(tr.doc, [Decoration.node(pos, pos + 1, { class: 'mp-image-replacing' }, { id })]);
      } else next = next.remove(next.find(undefined, undefined, (spec) => spec['id'] === meta.done));
      return next;
    },
  },
  props: { decorations: (state) => progressKey.getState(state) },
});

let nextId = 0;

/** Shows a box for a new image at `pos`; returns its id. `ratio` is width over height when known. */
export function beginImage(view: EditorView, pos: number, ratio: number | null): number {
  const id = ++nextId;
  view.dispatch(view.state.tr.setMeta(progressKey, { add: { id, pos, ratio } } satisfies ProgressMeta));
  return id;
}

/** Marks the image at `pos` as being replaced; returns its id. */
export function beginReplace(view: EditorView, pos: number): number {
  const id = ++nextId;
  view.dispatch(view.state.tr.setMeta(progressKey, { replace: { id, pos } } satisfies ProgressMeta));
  return id;
}

/** Where the progress `id` now is, or null when it is gone (an undo rebuilt the state). */
export function progressAt(state: EditorState, id: number): number | null {
  return progressKey.getState(state)?.find(undefined, undefined, (spec) => spec['id'] === id)[0]?.from ?? null;
}

/** A transaction that removes the progress `id`. */
export const endProgress = (state: EditorState, id: number) => state.tr.setMeta(progressKey, { done: id } satisfies ProgressMeta);

// ---- Files dropped or pasted ----

/** The files in a drop or paste that might be images; the host decides which it can use. */
export const imageFilesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((file) => file.type === '' || file.type.startsWith('image/'));

/**
 * Drop and paste of image files. `place` takes the files and where they go: the drop point, or
 * null for the selection on a paste. A paste that also carries text is left to the editor's own
 * paste handling. Put this plugin before `richPlugins(...)`, so it sees a file paste first.
 */
export function imageFiles(place: (files: File[], at: number | null) => void) {
  return new Plugin({
    props: {
      handleDrop(view, event) {
        const files = imageFilesOf(event.dataTransfer);
        if (files.length === 0) return false;
        event.preventDefault();
        place(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null);
        return true;
      },
      handlePaste(_view, event) {
        // Copied text from an office app often carries a picture of itself; the text wins.
        const data = event.clipboardData;
        if (data?.getData('text/plain') || data?.getData('text/html')) return false;
        const files = imageFilesOf(data);
        if (files.length === 0) return false;
        event.preventDefault();
        place(files, null);
        return true;
      },
    },
  });
}
