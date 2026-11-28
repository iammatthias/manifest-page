<script lang="ts">
  import { followKeyboard, iconMarkup, menu, SHELL, stepBack } from '@manifest/brand';
  import { tick, untrack } from 'svelte';
  import { pasteMessage, readMarkdownImport, readMarkdownImportOffPage, replaceImage as replaceImageAt } from '../markdown/convert';
  import type { BlockType } from '../markdown/schema';
  import { findUnsupportedSyntax } from '../markdown/unsupported';
  import { type MarkTool, type ToolbarState, type WrapTool, insertRule, removeLink, setBlock, setLink, toggleTool, wrapCommands } from '../rich/commands';
  import type { PasteSummary } from '../rich/plugins';
  import { IMAGE_WORDS, imageFilesOf } from '../rich/image-view';
  import type { DraftContent, DraftId, InsertedImage, SourceRange } from '../services';
  import { shownOffset } from '../source/splice';
  import type { EditKind, EditMode, EditorSelection } from '../state/history';
  import { type Mode, visibleMode } from '../state/mode';
  import { DraftSession, type SessionState } from '../state/session';
  import { type ImageOutcome, type SavedDraft, type WorkspaceProps, saveWord, tooLongToSave } from '../workspace';
  import ConflictDialog from './ConflictDialog.svelte';
  import ConversionDialog from './ConversionDialog.svelte';
  import { chooseFile, download, fileNameOf, fitHeight, obscuredEdges } from './dom';
  import LinkPopover from './LinkPopover.svelte';
  import PreviewView from './PreviewView.svelte';
  import RichEditor from './RichEditor.svelte';
  import SourceEditor from './SourceEditor.svelte';
  import ToolPill from './ToolPill.svelte';

  let {
    draftId,
    drafts,
    analysis,
    preview,
    assets,
    publication,
    renderEdition,
    conversions,
    note = null,
    scheduler,
    onOpenShelf,
    onPublish,
    onLook,
    onSaveState,
    images,
    onDraftChange,
  }: WorkspaceProps = $props();

  let session: DraftSession | null = null;
  let unsubscribe: (() => void) | null = null;
  let shown = $state.raw<SessionState | null>(null);
  let problem = $state('');
  // A draft opens in well under 300 ms (about 30 ms, 70 ms at six times slower CPU), so nothing shows
  // while it loads; a load slower than 300 ms is announced to screen readers only.
  $effect(() => {
    if (shown || problem) return;
    const timer = setTimeout(() => announce('Opening'), 300);
    return () => clearTimeout(timer);
  });
  let tools = $state.raw<ToolbarState | null>(null);
  let announcement = $state('');
  let rich = $state<RichEditor>();
  let source = $state<SourceEditor>();
  let titleField = $state<HTMLTextAreaElement>();
  let page = $state<HTMLElement>();
  let linkPopover = $state<LinkPopover>();
  let conflictDialog = $state<ConflictDialog>();
  let modeButton = $state<HTMLButtonElement>();
  let modeMenu = $state<HTMLElement>();
  const scrollEdges = obscuredEdges();
  /** The question about unsupported Markdown opens when the writer asks for Writing, never by itself on load. */
  let asking = $state(false);
  /** Set while the writer's request for Writing is being read, so the question opens as soon as the reading finds something. */
  let askedForWriting = false;
  /** A brief "Saved" after a failed or conflicted save recovers; autosaves stay silent. */
  let savedFlash = $state(false);
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  function flashSaved() {
    savedFlash = true;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (savedFlash = false), 2000);
  }
  $effect(() => () => clearTimeout(savedTimer));
  const tooLong = $derived(shown?.save.status === 'failed' ? tooLongToSave(shown.markdown) : false);
  $effect(() => {
    // Read first, so the effect follows every change even while no request is waiting.
    const current = shown;
    if (!current || !askedForWriting) return;
    if (current.mode.kind === 'confirmingWrite') asking = true;
    if (current.mode.kind !== 'editing' || current.mode.mode !== 'source') askedForWriting = false;
  });

  // The caret each editor had when the writer left it, kept while the text is unchanged (MP-EDT-012).
  let remembered: { markdown: string; selection: EditorSelection } | null = null;
  const remember = (selection: EditorSelection) => {
    if (shown) remembered = { markdown: shown.markdown, selection };
  };
  const resumeFor = (markdown: string) => (remembered?.markdown === markdown ? remembered.selection : null);

  /** The editor on the page: Preview opens over it, so the text, caret and scroll stay where they were. */
  const editing = $derived<EditMode>(!shown ? 'write' : shown.mode.kind === 'previewing' ? shown.mode.returnTo : shown.mode.kind === 'confirmingWrite' ? 'source' : shown.mode.mode);
  const mode = $derived<Mode>(shown ? visibleMode(shown.mode) : 'write');
  const MODES: Array<{ mode: Mode; label: string; icon: 'write' | 'preview' | 'markdown' }> = [
    { mode: 'write', label: 'Writing', icon: 'write' },
    { mode: 'preview', label: 'Preview', icon: 'preview' },
    { mode: 'source', label: 'Markdown', icon: 'markdown' },
  ];
  const currentMode = $derived(MODES.find((entry) => entry.mode === mode)!);

  $effect(() => followKeyboard(window));
  $effect(() => (page ? stepBack(page) : undefined));
  $effect(() => (modeMenu && modeButton ? menu(modeMenu, modeButton, { side: 'below', align: 'end' }) : undefined));

  /** Polite announcements for outcomes, never for keystrokes or routine autosaves (MP-A11Y-004). */
  function announce(text: string) {
    announcement = '';
    requestAnimationFrame(() => (announcement = text));
  }

  /** Pending edits of a closed session are still saved; it is disposed after the flush. */
  function close(old: DraftSession | null) {
    if (old) void old.flush().finally(() => old.dispose());
  }

  function attach(next: DraftSession) {
    asking = false;
    remembered = null;
    unsubscribe?.();
    close(session);
    session = next;
    let previous: SessionState | null = null;
    // A failed or conflicted save recovers through "saving", so the way back is remembered, not read from one step.
    let recovering = false;
    unsubscribe = next.subscribe((update) => {
      const was = previous;
      previous = update;
      shown = update;
      if (!was || was.save !== update.save) onSaveState?.(update.save, next.content);
      if (!was) return;
      const before = was.save.status;
      const now = update.save;
      if (now.status === 'failed' && before !== 'failed') {
        console.warn('Draft not saved', now.message);
        announce(tooLongToSave(next.content.markdown) ? 'This draft is too long to save. Shorten it.' : 'Not saved. Try again.');
      }
      if (now.status === 'conflict' && before !== 'conflict') announce('This draft changed in another tab. Your text is kept.');
      if (now.status === 'failed' || now.status === 'conflict') recovering = true;
      else if (now.status === 'saved' && recovering) {
        recovering = false;
        announce('Saved');
        flashSaved();
      }
    });
  }

  const sessionOptions = () => ({ ...(scheduler ? { scheduler } : {}), ...(analysis ? { analysis } : {}) });

  let latestLoad = 0;
  async function load(id: DraftId) {
    const ticket = ++latestLoad;
    problem = '';
    try {
      const draft = await drafts.load(id);
      // A later request superseded this one while it loaded or was read.
      if (ticket !== latestLoad) return;
      const opened = await DraftSession.open(draft, drafts, sessionOptions());
      if (ticket !== latestLoad) return opened.dispose();
      attach(opened);
      await tick();
      fitTitle();
      // An empty draft is a new one: the caret starts in the title.
      if (draft.title === '' && draft.markdown === '') titleField?.focus();
    } catch (error) {
      if (ticket !== latestLoad) return;
      console.warn('Draft could not be opened', error);
      problem = 'This draft could not be opened. Go home and try again.';
    }
  }

  // The host changes draftId to open another draft; reload only for another draft.
  $effect(() => {
    if (draftId !== untrack(() => shown?.id)) void load(draftId);
  });
  $effect(() => () => {
    unsubscribe?.();
    close(session);
  });

  // Leaving the page is one more save attempt, not a guarantee (MP-ARC-009).
  $effect(() => {
    const flushNow = () => void session?.flush();
    const onVisibility = () => document.visibilityState === 'hidden' && flushNow();
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  /** Saves now. Resolves with the saved draft, or null when the save did not go through (and says why). */
  export async function flush(): Promise<SavedDraft | null> {
    if (!session) return null;
    const result = await session.flush();
    if (result.status === 'saved') return { id: session.state.id, ...session.content, revision: result.revision };
    announce(result.status === 'conflict' ? 'Choose which version to keep first.' : 'This draft is not saved. Try again, or use Export Markdown.');
    return null;
  }

  /** Returns to the text: at a range of the Markdown when one is given, else at the start. */
  export async function reveal(range: SourceRange | null): Promise<void> {
    if (!session || !shown) return;
    if (shown.mode.kind === 'previewing') session.requestMode(shown.mode.returnTo);
    await tick();
    if (!range) return void (editing === 'write' ? rich?.focusStart() : source?.focusStart());
    const { markdown } = session.content;
    const from = shownOffset(markdown, range.from);
    const to = shownOffset(markdown, range.to);
    if (editing === 'write') rich?.selectShown(markdown, from, to);
    else source?.select(from, to);
  }

  /** The host stored the open draft's saved content at a new revision, such as moving it to a publication. */
  export function rebase(draft: SavedDraft): boolean {
    if (!session || session.state.id !== draft.id) return false;
    return session.rebase({ title: draft.title, markdown: draft.markdown }, draft.revision);
  }

  export function focusTitle(): void {
    titleField?.focus();
  }

  async function changeMode(next: Mode) {
    // Preview compiles with the images the draft holds, which a save attaches.
    if (next === 'preview') await session?.flush();
    askedForWriting = next === 'write';
    session?.requestMode(next);
    asking = session?.state.mode.kind === 'confirmingWrite';
    if (next !== 'preview') void tick().then(() => (editing === 'write' ? rich?.focus() : source?.focus()));
  }

  function leavePreview() {
    if (shown?.mode.kind === 'previewing') session?.requestMode(shown.mode.returnTo);
  }

  function activeSelection(): EditorSelection {
    if (editing === 'write' && rich) return rich.selection();
    if (source) return source.selection();
    return { mode: 'source', anchor: 0, head: 0 };
  }

  const edit = (markdown: string, before: EditorSelection, kind: EditKind) => session?.edit(markdown, before, kind);
  const undo = () => session?.undo(activeSelection());
  const redo = () => session?.redo(activeSelection());

  // ---- title ----

  function fitTitle() {
    if (titleField) fitHeight(titleField);
  }

  // A title wraps differently at another width (a phone turned, a window resized): refit it then too.
  $effect(() => {
    if (!titleField) return;
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      fitTitle();
    });
    observer.observe(titleField);
    return () => observer.disconnect();
  });

  function onTitleInput() {
    if (!titleField) return;
    // A title is one line: a pasted line break becomes a space.
    if (/[\r\n]/.test(titleField.value)) titleField.value = titleField.value.replace(/\s*[\r\n]+\s*/g, ' ');
    session?.setTitle(titleField.value);
    fitTitle();
  }

  function onTitleKeydown(event: KeyboardEvent) {
    const atEnd = titleField && titleField.selectionStart === titleField.value.length && titleField.selectionEnd === titleField.value.length;
    if (event.key === 'Enter' || (event.key === 'ArrowDown' && atEnd)) {
      event.preventDefault();
      if (editing === 'write') rich?.focusStart();
      else source?.focusStart();
    }
  }

  function toTitleEnd() {
    if (!titleField) return;
    titleField.focus();
    titleField.setSelectionRange(titleField.value.length, titleField.value.length);
  }

  // ---- tools ----

  let linkAnchor: HTMLElement | null = null;
  function openLink(anchor?: HTMLElement) {
    linkAnchor = anchor ?? document.querySelector<HTMLElement>('.mp-pill [aria-label="Link"]');
    if (editing === 'write') rich?.hold(true);
    if (linkAnchor) linkPopover?.open(linkAnchor, editing === 'write' ? (tools?.link.href ?? null) : null);
  }

  function applyLink(href: string) {
    if (editing === 'write') return rich?.run(setLink(href), 'format');
    const selected = source?.selection();
    if (!source || !selected || !shown) return;
    const from = Math.min(selected.anchor, selected.head);
    const to = Math.max(selected.anchor, selected.head);
    const text = source.selectedText() || href;
    source.replace(from, to, `[${text}](${href})`, [from + 1, from + 1 + text.length], 'format');
  }

  function markTool(tool: MarkTool) {
    if (editing === 'write') return rich?.run(toggleTool(tool), 'format');
    const wrap = { bold: '**', italic: '*', code: '`' }[tool];
    const selected = source?.selection();
    if (!source || !selected) return;
    const from = Math.min(selected.anchor, selected.head);
    const to = Math.max(selected.anchor, selected.head);
    const text = source.selectedText();
    source.replace(from, to, `${wrap}${text}${wrap}`, [from + wrap.length, to + wrap.length], 'format');
  }

  // ---- images ----

  let fileInput = $state<HTMLInputElement>();
  /** What the open file chooser is for: new images, or the image `src` replaced. */
  let choosing: { kind: 'add' } | { kind: 'replace'; src: string } = { kind: 'add' };
  /** Pictures being made smaller right now. */
  let adding = $state(0);
  let imageNote = $state('');
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  /** One short line above the pill that clears by itself; screen readers hear it too. */
  function refuse(message: string) {
    // Shown afresh each time, so the same refusal twice is seen and heard twice.
    imageNote = '';
    requestAnimationFrame(() => (imageNote = message));
    announce(message);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (imageNote = ''), 6000);
  }
  $effect(() => () => clearTimeout(noteTimer));

  /** Opens the system's file chooser. Called straight from the tap, so phones allow it. */
  function chooseImages(purpose: typeof choosing) {
    if (!fileInput) return;
    choosing = purpose;
    fileInput.multiple = purpose.kind === 'add';
    fileInput.value = '';
    fileInput.click();
  }

  function onFilesChosen() {
    const files = [...(fileInput?.files ?? [])];
    if (files.length === 0) return;
    if (choosing.kind === 'replace') void replaceImage(choosing.src, files[0]!);
    else void addFiles(files, null);
  }

  const imageMarkdown = (image: InsertedImage) => `![${image.alt.replace(/[[\]\\]/g, '\\$&')}](${image.src})`;

  async function outcomeOf(work: () => Promise<ImageOutcome>): Promise<InsertedImage | null> {
    const outcome = await work().catch((error: unknown): ImageOutcome => ({ kind: 'refused', message: error instanceof Error ? error.message : String(error) }));
    if (outcome.kind === 'refused') refuse(outcome.message);
    return outcome.kind === 'image' ? outcome.image : null;
  }

  /** Adds pictures one after another, each shown where it will sit while it is made smaller. */
  async function addFiles(files: File[], at: number | null) {
    if (!images || !session) return;
    const host = images;
    const ratios = await Promise.all(files.map((file) => host.ratio?.(file).catch(() => null) ?? null));
    const ids = ratios.map((ratio) => (editing === 'write' ? (rich?.beginImage(at, ratio) ?? null) : null));
    adding += files.length;
    announce(IMAGE_WORDS.busy);
    for (const [index, file] of files.entries()) {
      // The earlier files of this batch are in the text by now; count only other batches still being made.
      const others = adding - (files.length - index);
      const image = await outcomeOf(() => host.add(file, session!.content, others));
      adding--;
      if (editing === 'write' && rich) rich.finishImage(ids[index] ?? null, image);
      else if (image) source?.insertBlock(imageMarkdown(image));
    }
  }

  async function replaceImage(src: string, file: File) {
    if (!images || !session) return;
    const host = images;
    const id = editing === 'write' ? (rich?.beginReplace(src) ?? null) : null;
    adding++;
    announce(IMAGE_WORDS.busy);
    const image = await outcomeOf(() => host.replace(file, session!.content, src));
    adding--;
    if (editing === 'write' && rich) rich.finishReplace(id, src, image);
    else if (image && session) session.replaceSource(session.content.markdown.split(`(${src})`).join(`(${image.src})`), activeSelection());
  }

  /** An address that is refused says why in the page's notice, not in the text. */
  const noticedAssets = $derived<typeof assets>(
    assets.external
      ? {
          ...assets,
          external: async (url: string) => {
            const answer = await assets.external!(url);
            if ('refused' in answer) refuse(answer.refused);
            return answer;
          },
        }
      : assets,
  );

  const imageActions = $derived(
    images
      ? {
          replace: (src: string) => chooseImages({ kind: 'replace', src }),
          choices: (src: string) => (session && assets.choices ? assets.choices(src, session.content) : Promise.resolve(null)),
        }
      : null,
  );

  // A picture dropped anywhere on the page goes in at the caret, and the browser never opens the file instead.
  $effect(() => {
    if (!images) return;
    const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files');
    const over = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      const files = imageFilesOf(event.dataTransfer);
      if (files.length > 0 && shown?.mode.kind !== 'previewing') void addFiles(files, null);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  });

  /** Puts the caret in the first image description still empty, from wherever the writer is. */
  export async function describeImage(): Promise<void> {
    if (!session || !shown) return;
    if (shown.mode.kind === 'previewing') session.requestMode(shown.mode.returnTo);
    await tick();
    if (editing === 'write') {
      if (!rich?.describe()) rich?.focus();
      return;
    }
    const at = session.content.markdown.search(/!\[\s*\]\(asset:/);
    if (at >= 0) source?.select(at + 2, at + 2);
  }

  async function publish() {
    leavePreview();
    const saved = await flush();
    if (saved) onPublish(saved);
  }

  function exportMarkdown() {
    if (!session) return;
    const { title, markdown } = session.content;
    download(markdown, fileNameOf(title, 'draft', 'md'), 'text/markdown;charset=utf-8');
  }

  async function newDraftFrom(content: DraftContent) {
    try {
      const created = await drafts.create(content);
      attach(await DraftSession.open(created, drafts, sessionOptions()));
      onDraftChange?.(created.id);
      await tick();
      fitTitle();
      return true;
    } catch (error) {
      console.warn('Draft was not made', error);
      announce('The draft was not made. Try again.');
      return false;
    }
  }

  /** Imports a Markdown file as a new draft; findings show in Markdown before any conversion. */
  async function importFile() {
    const file = await chooseFile('.md,.markdown,.txt,text/markdown,text/plain');
    if (!file || !(await flush())) return;
    const text = await file.text();
    const imported = analysis ? await readMarkdownImportOffPage(text, file.name, analysis, new AbortController().signal).catch(() => null) : readMarkdownImport(text, file.name);
    if (!imported) return announce('This file could not be read. Choose a Markdown file.');
    if (!(await newDraftFrom({ title: imported.title, markdown: imported.markdown }))) return;
    announce(
      imported.remoteImages > 0
        ? `Imported. ${imported.remoteImages === 1 ? '1 image is' : `${imported.remoteImages} images are`} not on this device.`
        : 'Imported as a new draft.',
    );
  }

  /** Keeps a finding's syntax as text through the host's rewrite, as one undo step (MP-CNT-002). */
  function keepAsLiteral(range: SourceRange) {
    if (!session || !conversions) return;
    const { markdown } = session.content;
    const finding = findUnsupportedSyntax(markdown).find((item) => item.range.from === range.from && item.range.to === range.to);
    if (!finding) return;
    try {
      session.replaceSource(conversions.keepAsLiteral(markdown, finding.diagnostic), activeSelection());
      announce('Kept as text.');
    } catch {
      announce('This cannot be kept as text. Edit it in Markdown instead.');
    }
  }

  /** Replaces an image that is not on this device with a local copy the host imports. */
  async function importImage(range: SourceRange) {
    if (!images || !session) return;
    const host = images;
    const file = await chooseFile(host.accept);
    if (!file) return;
    const image = await outcomeOf(() => host.add(file, session!.content, 0));
    if (image && session) session.replaceSource(replaceImageAt(session.content.markdown, range, image), activeSelection());
  }

  const pasted = (summary: PasteSummary) => announce(pasteMessage(summary));
  /** Saving is silent: the word is data for tests and tools, never on screen. A failure shows as a corner note. */
  const saveState = $derived(shown ? saveWord(shown.save) : 'Saved');
</script>

<!--
  The shared header, bare: the canvas runs to the edge, so it floats over the page with no rule and no
  lockup (Home is the way back). Home sits first at the left, the mode control and Publish at the right.
-->
<header class={SHELL.header} data-bare data-back>
<div class={SHELL.inner}>
<div class="{SHELL.start} mp-corner-start">
  <button type="button" class="mp-corner-button" aria-label="Home" data-tip="Home" onclick={() => onOpenShelf()}
    >{@html iconMarkup('home')}</button
  >
</div>

<div class="{SHELL.end} mp-corner-end">
  <button type="button" class="mp-corner-control" bind:this={modeButton} aria-label={`Mode: ${currentMode.label}`} disabled={!shown}
    >{@html iconMarkup(currentMode.icon)}<span>{currentMode.label}</span>{@html iconMarkup('caret')}</button
  >
  <button type="button" class="mp-corner-control mp-corner-primary" disabled={!shown} onclick={publish}>Publish</button>
  {#if shown?.save.status === 'failed'}
    <p class="mp-notice mp-corner-note" data-tone="error" role="alert">
      {@html iconMarkup('warning')}
      {#if tooLong}
        <span>This draft is too long to save. Shorten it.</span>
      {:else}
        <span>Not saved.</span>
        <button type="button" class="mp-button mp-button-text" onclick={() => session?.flush()}>Try again</button>
      {/if}
    </p>
  {:else if shown?.save.status === 'conflict'}
    <p class="mp-notice mp-corner-note" data-tone="error" role="alert">
      {@html iconMarkup('warning')}<span>This draft changed in another tab.</span>
      <button type="button" class="mp-button mp-button-text" onclick={(event) => conflictDialog?.open(event.currentTarget)}>Choose a version</button>
    </p>
  {:else if shown?.mode.kind === 'confirmingWrite' && !asking}
    <p class="mp-notice mp-corner-note" role="status" data-part="conversion-note">
      <span>Writing cannot show some of this Markdown.</span>
      <button type="button" class="mp-button mp-button-text" onclick={() => (asking = true)}>Show</button>
    </p>
  {:else if savedFlash}
    <p class="mp-notice mp-corner-note" data-part="saved-note"><span>Saved</span></p>
  {:else if note}
    <p class="mp-notice mp-corner-note" role="status" data-part="corner-note">
      <span>{note.text}</span>
      {#if note.action}
        {@const action = note.action}
        <button type="button" class="mp-button mp-button-text" onclick={() => action.run()}>{action.label}</button>
      {/if}
    </p>
  {/if}
</div>
</div>
</header>

<div class="mp-menu" id="mp-mode-menu" popover role="menu" aria-label="Mode" bind:this={modeMenu}>
  {#each MODES as entry (entry.mode)}
    <button type="button" class="mp-menu-item" role="menuitemradio" aria-checked={mode === entry.mode} onclick={() => changeMode(entry.mode)}
      >{@html iconMarkup('check')}{entry.label}</button
    >
  {/each}
  {#if onLook}
    <hr class="mp-menu-separator" />
    <button type="button" class="mp-menu-item" role="menuitem" data-part="look" onclick={() => modeButton && onLook(modeButton)}>{@html iconMarkup('settings')}Look</button>
  {/if}
</div>

<main class="mp-page" data-save={saveState} aria-busy={shown || problem ? undefined : 'true'} bind:this={page}>
  {#if problem}
    <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>
  {:else if shown}
    <textarea
      bind:this={titleField}
      class="mp-title-field"
      rows="1"
      placeholder="Title"
      aria-label="Title"
      maxlength="160"
      enterkeyhint="next"
      autocomplete="off"
      autocapitalize="sentences"
      spellcheck="true"
      value={shown.title}
      oninput={onTitleInput}
      onkeydown={onTitleKeydown}
    ></textarea>
    {#if publication}<p class="mp-page-byline">{publication.name}</p>{:else}<div class="mp-page-byline" aria-hidden="true"></div>{/if}
    <!-- Each draft gets its own editor: a new session must never inherit the last draft's document. -->
    {#key shown.id}
    {#if editing === 'write'}
      <RichEditor
        bind:this={rich}
        markdown={shown.markdown}
        restore={shown.restore}
        resume={resumeFor(shown.markdown)}
        onLeave={remember}
        assets={noticedAssets}
        {imageActions}
        onImageFiles={images ? (files, at) => void addFiles(files, at) : undefined}
        onEdit={edit}
        onTools={(next) => (tools = next)}
        onUndo={undo}
        onRedo={redo}
        onOpenLink={() => openLink()}
        onPasted={pasted}
        {conversions}
        {analysis}
        {scrollEdges}
        onExitTop={toTitleEnd}
      />
    {:else}
      <SourceEditor
        bind:this={source}
        markdown={shown.markdown}
        restore={shown.restore}
        resume={resumeFor(shown.markdown)}
        onLeave={remember}
        onEdit={edit}
        onUndo={undo}
        onRedo={redo}
        onOpenLink={() => openLink()}
        onExitTop={toTitleEnd}
      />
    {/if}
    {/key}
  {/if}
</main>

{#if shown}
  <ToolPill
    mode={editing}
    tools={editing === 'write' ? tools : null}
    canUndo={shown.canUndo}
    canRedo={shown.canRedo}
    images={!!images}
    imageBusy={adding > 0 && editing === 'source'}
    note={imageNote}
    onBlock={(type: BlockType) => rich?.run(setBlock(type), 'format')}
    onWrap={(tool: WrapTool) => rich?.run(wrapCommands[tool], 'structure')}
    onMark={markTool}
    onLink={openLink}
    onRule={() => rich?.run(insertRule, 'structure')}
    onImage={() => chooseImages({ kind: 'add' })}
    onUndo={undo}
    onRedo={redo}
    onImport={importFile}
    onExport={exportMarkdown}
  />
{/if}

{#if shown?.mode.kind === 'confirmingWrite' && asking}
  <ConversionDialog
    findings={shown.mode.findings}
    onConvert={() => {
      asking = false;
      session?.confirmConversion();
    }}
    onStay={() => {
      asking = false;
      session?.cancelConversion();
    }}
    onShowRange={(range) => {
      asking = false;
      void reveal(range);
    }}
    onKeepAsLiteral={conversions ? keepAsLiteral : undefined}
  />
{/if}

{#if shown && mode === 'preview'}
  <PreviewView
    title={shown.title}
    markdown={shown.markdown}
    service={preview}
    {publication}
    {renderEdition}
    onBack={leavePreview}
    onPublish={publish}
    onShowRange={(range) => void reveal(range)}
    onKeepAsLiteral={conversions ? keepAsLiteral : undefined}
    onImportImage={images ? importImage : undefined}
  />
{/if}

<LinkPopover
  bind:this={linkPopover}
  onApply={applyLink}
  onRemove={() => rich?.run(removeLink, 'format')}
  onClose={() => {
    rich?.hold(false);
    if (editing === 'write') rich?.focus();
    else source?.focus();
  }}
/>

<ConflictDialog
  bind:this={conflictDialog}
  onLoadStored={() => session?.adoptStoredVersion(activeSelection())}
  onKeepMine={() => session?.keepMine()}
  onSaveAsNew={() => session && void newDraftFrom(session.content)}
/>

{#if images}
  <input type="file" class="mp-file-input" tabindex="-1" aria-hidden="true" accept={images.accept} bind:this={fileInput} onchange={onFilesChosen} data-part="image-file" />
{/if}

<div class="mp-visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
