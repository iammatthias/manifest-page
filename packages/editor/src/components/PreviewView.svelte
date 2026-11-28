<script lang="ts">
  import { NEUTRAL_LOOK, applyPublicationLook, arrangeSheet, createMark, iconMarkup, openDialog, SHELL } from '@manifest/brand';
  import type { CompileResult, Diagnostic, PreviewService, SourceRange } from '../services';
  import type { DraftPublication, RenderEdition } from '../workspace';

  interface Props {
    title: string;
    markdown: string;
    service: PreviewService;
    publication: DraftPublication | null;
    renderEdition: RenderEdition;
    onBack: () => void;
    onPublish: () => void;
    /** Returns to the text with the caret at a problem. */
    onShowRange: (range: SourceRange) => void;
    onKeepAsLiteral?: ((range: SourceRange) => void) | undefined;
    /** Replaces an image that is not on this device with a local copy; absent when the host has no images. */
    onImportImage?: ((range: SourceRange) => void) | undefined;
  }

  let { title, markdown, service, publication, renderEdition, onBack, onPublish, onShowRange, onKeepAsLiteral, onImportImage }: Props = $props();

  /** The look Preview uses before the writer has chosen one. */
  const look = $derived(publication?.look ?? NEUTRAL_LOOK);
  /** A letter signs the publication's name at the end, in place of a masthead. */
  const letter = $derived(look.layout === 'letter');

  let dialog = $state<HTMLDialogElement>();
  let sheet = $state<HTMLElement>();
  let body = $state<HTMLElement>();
  let masthead = $state<HTMLElement>();
  let result = $state<CompileResult | { ok: 'pending' } | { ok: 'error' }>({ ok: 'pending' });
  const diagnostics = $derived(result.ok === true || result.ok === false ? result.diagnostics : []);
  const errors = $derived(diagnostics.filter((d) => d.severity === 'error'));
  const today = new Date();

  $effect(() => {
    if (!dialog) return;
    const shown = dialog;
    void openDialog(shown).then((how: string) => how !== 'leave' && onBack());
    return () => shown.open && shown.close('leave');
  });

  $effect(() => {
    if (sheet) applyPublicationLook(sheet, look);
  });

  // The publisher mark is built as DOM, before the name.
  $effect(() => {
    if (!masthead || !publication) return;
    masthead.querySelector('.mp-mark')?.remove();
    const mark = createMark(document, publication.markSeed, 24);
    if (letter) masthead.append(mark);
    else masthead.prepend(mark);
  });

  // Preview compiles a copy of the source and never writes to the draft (MP-EDT-007).
  $effect(() => {
    const controller = new AbortController();
    const source = markdown;
    const target = body;
    result = { ok: 'pending' };
    service.compile(source, controller.signal).then(
      (compiled) => {
        if (controller.signal.aborted) return;
        result = compiled;
        target?.replaceChildren(compiled.ok ? renderEdition(compiled.nodes, { document, onAnchor }) : '');
        arranged += 1;
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn('Preview failed', error);
        result = { ok: 'error' };
      },
    );
    return () => controller.abort();
  });

  // What the stylesheet cannot count: a long title, a short entry, and broadsheet's runs between headings.
  let arranged = $state(0);
  $effect(() => {
    void arranged;
    if (sheet && body) arrangeSheet(sheet, body, { title: title || 'Untitled', runs: look.layout === 'broadsheet' });
  });

  /** An in-document link moves focus to its heading inside the preview. */
  function onAnchor(id: string, found: HTMLElement | null) {
    const target = found ?? [...(body?.querySelectorAll('[id]') ?? [])].find((element) => element.id === id);
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    }
  }

  const where = (diagnostic: Diagnostic) => (diagnostic.range ? `Line ${diagnostic.range.start.line}: ` : '');
  const dateText = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(today);
</script>

<dialog class="mp-dialog" data-size="full" aria-label="Preview" bind:this={dialog}>
  <!-- The controls take the sheet's own scheme, so they read as one calm layer on every palette. -->
  <!-- The shared header, bare like the writing page's: the way back first at the left, Publish at the right. -->
  <header class={SHELL.header} data-bare data-back data-theme={look.ground.scheme}>
    <div class={SHELL.inner}>
      <div class="{SHELL.start} mp-corner-start">
        <button type="button" class="mp-corner-control" onclick={() => onBack()}>{@html iconMarkup('write')}Back to writing</button>
      </div>
      <div class="{SHELL.end} mp-corner-end">
        <button type="button" class="mp-corner-control mp-corner-primary" onclick={() => onPublish()}>Publish</button>
      </div>
    </div>
  </header>

  <article class="mp-pub" bind:this={sheet} aria-busy={result.ok === 'pending'}>
    <div class="mp-pub-page">
      {#if !publication || diagnostics.length > 0 || result.ok === 'error'}
        <section class="mp-pub-notes" aria-label="Notes on this preview">
          {#if !publication}
            <p class="mp-notice">Default look</p>
          {/if}
          {#if result.ok === 'error'}
            <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}Preview failed. Try again.</p>
          {/if}
          {#if errors.length > 0}
            <p class="mp-notice"><strong>Fix these first</strong></p>
          {/if}
          {#each diagnostics as diagnostic, index (index)}
            <p class="mp-notice" data-tone={diagnostic.severity === 'error' ? 'error' : undefined} data-severity={diagnostic.severity}>
              {@html iconMarkup('warning')}<span>{where(diagnostic)}{diagnostic.message}</span>
              {#if diagnostic.range}
                {@const range = diagnostic.range}
                <button type="button" class="mp-button mp-button-text" onclick={() => onShowRange(range)}>Go to the text</button>
                {#if onKeepAsLiteral && diagnostic.action === 'keep-as-literal'}
                  <button type="button" class="mp-button mp-button-text" onclick={() => onKeepAsLiteral(range)}>Keep as text</button>
                {/if}
                {#if onImportImage && diagnostic.action === 'import-local-media'}
                  <button type="button" class="mp-button mp-button-text" onclick={() => onImportImage(range)}>Import image</button>
                {/if}
              {/if}
            </p>
          {/each}
        </section>
      {/if}
      <header class="mp-pub-head">
        {#if publication && !letter}
          <div class="mp-pub-masthead" bind:this={masthead}>
            <p class="mp-pub-name">{publication.name}</p>
          </div>
        {/if}
        <p class="mp-pub-dateline">
          {#if publication}<span class="mp-pub-number"><span>No.</span> <span>{publication.nextNumber}</span></span><span class="mp-pub-dot" aria-hidden="true">·</span>{/if}
          <time datetime={today.toISOString().slice(0, 10)}>{dateText}</time>
        </p>
        <h1 class="mp-pub-title">{title || 'Untitled'}</h1>
      </header>
      <div class="mp-pub-body" bind:this={body}></div>
      {#if publication && letter}
        <div class="mp-pub-signoff" bind:this={masthead}>
          <p class="mp-pub-name">{publication.name}</p>
        </div>
      {/if}
    </div>
  </article>
</dialog>
