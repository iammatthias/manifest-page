import type { PublicationLook } from '@manifest/brand';
import type {
  AnalysisService,
  AssetResolver,
  ConversionService,
  DraftContent,
  DraftId,
  DraftService,
  InertNode,
  InsertedImage,
  PreviewService,
  Revision,
} from './services';
import type { SaveState, Scheduler } from './state/autosave';

/** A draft confirmed saved, handed to the host's publish flow. */
export interface SavedDraft extends DraftContent {
  id: DraftId;
  revision: Revision;
}

/** The publication a draft belongs to, as Preview and the byline show it. */
export interface DraftPublication {
  name: string;
  look: PublicationLook;
  /** Seed of the publisher mark in the masthead (`seedFromIdentity`). */
  markSeed: number;
  /** The number the next edition will carry. */
  nextNumber: number;
}

/**
 * Draws the compiler's inert tree as DOM. The host passes the one renderer the reader page uses, so
 * Preview shows an edition exactly as a reader will; the host also supplies the images it has.
 */
export type RenderEdition = (
  nodes: readonly InertNode[],
  options: { document: Document; onAnchor?: (id: string, target: HTMLElement | null) => void },
) => DocumentFragment;

/** A picture the host made ready to insert, or the one short line saying why it could not. */
export type ImageOutcome = { kind: 'image'; image: InsertedImage } | { kind: 'refused'; message: string };

/** The host's image tool: it reads, checks and optimizes a file on this device. */
export interface ImageHost {
  /** The file chooser's accept list. */
  accept: string;
  /** Makes `file` ready to add to `content`, the draft as it stands. `adding` counts other pictures still being made. */
  add(file: File, content: DraftContent, adding: number): Promise<ImageOutcome>;
  /** The picture's width over its height as it will show, read from its header, or null when unknown. */
  ratio?(file: File): Promise<number | null>;
  /** Makes `file` ready to take the place of the image `src` in `content`. */
  replace(file: File, content: DraftContent, src: string): Promise<ImageOutcome>;
}

export interface CornerNote {
  text: string;
  action?: { label: string; run: () => void } | null;
}

/** The save status as one word, for the shelf button's tooltip and the shelf. */
export type SaveWord = 'Saved' | 'Saving' | 'Not saved';

/** The most characters a stored draft holds, as the draft operations check them. */
const DRAFT_MARKDOWN_CHARACTERS = 1_048_576;

/** True when the text is over what a draft can store, which no retry changes. */
export function tooLongToSave(markdown: string): boolean {
  if (markdown.length <= DRAFT_MARKDOWN_CHARACTERS) return false;
  let length = 0;
  for (const _ of markdown) length++;
  return length > DRAFT_MARKDOWN_CHARACTERS;
}

export function saveWord(save: SaveState): SaveWord {
  switch (save.status) {
    case 'saved':
      return 'Saved';
    case 'dirty':
    case 'saving':
      return 'Saving';
    case 'failed':
    case 'conflict':
      return 'Not saved';
  }
}

/**
 * Props of `Workspace.svelte`, the writing page. The editor owns the page, its title and text, the
 * mode control, the tool pill, the link field, the save notices and the Preview takeover. The host
 * owns storage, compiling, the shelf, publishing and the publication's look.
 */
export interface WorkspaceProps {
  draftId: DraftId;
  drafts: DraftService;
  /** Reads large drafts, imports and pastes off the page thread. Without it they are read on the page. */
  analysis?: AnalysisService;
  preview: PreviewService;
  assets: AssetResolver;
  /** The draft's publication, or null while it has none (Preview then uses a neutral look). */
  publication: DraftPublication | null;
  renderEdition: RenderEdition;
  /** HTML paste conversion and keep-as-literal, from `@manifest/content`. */
  conversions?: ConversionService;
  /**
   * One quiet line under the top-right controls, with at most one action: a link that will be too
   * long for some apps, or the site's own news (an update, working offline). The page moves down
   * while it shows, so it never covers the writing.
   */
  note?: CornerNote | null;
  /** Replaces the real timer, for tests. */
  scheduler?: Scheduler;
  onOpenShelf: () => void;
  /** Called after the draft is flushed and the save confirmed. */
  onPublish: (draft: SavedDraft) => void;
  /** Opens the look the draft publishes in. `opener` takes focus back. Absent, the editor offers no look control. */
  onLook?: ((opener: HTMLElement) => void) | undefined;
  /** Every save status change, with the newest content (saved or not). */
  onSaveState?: (save: SaveState, content: DraftContent) => void;
  /** Makes chosen, dropped and pasted pictures ready to insert. Absent, the editor offers no image tool. */
  images?: ImageHost;
  /** The editor created a draft (an imported Markdown file, or a conflicting copy). */
  onDraftChange?: (id: DraftId) => void;
}
