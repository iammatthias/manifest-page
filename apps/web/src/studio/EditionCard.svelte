<script lang="ts">
  // An edition as a small page in its publication's look: the publish card, the published card and
  // the look chooser's live page. Drawn by the `publication` part, with the one edition renderer.
  import { applyPublicationLook, arrangeSheet, createMark, type PublicationLook } from '@manifest/brand';
  import type { InertNode } from '@manifest/editor';
  import { renderCard } from './render';

  interface Props {
    /** Null for an issue without a publication: no masthead. */
    name: string | null;
    look: PublicationLook;
    /** Null before the publisher exists: no mark yet. */
    markSeed: number | null;
    title: string;
    /** The first blocks of the compiled text, or null while they compile. */
    nodes: readonly InertNode[] | null;
    number?: number | null;
    date?: string | null;
    /** When the entry expires, if it does. */
    expiresAt?: string | null;
  }

  let { name, look, markSeed, title, nodes, number = null, date = null, expiresAt = null }: Props = $props();

  let sheet = $state<HTMLElement>();
  let masthead = $state<HTMLElement>();
  let body = $state<HTMLElement>();

  $effect(() => {
    if (sheet) applyPublicationLook(sheet, look);
  });
  $effect(() => {
    if (sheet) arrangeSheet(sheet, null, { title: title || 'Untitled', runs: false });
  });
  $effect(() => {
    if (!masthead) return;
    masthead.querySelector('.mp-mark')?.remove();
    if (markSeed !== null) masthead.prepend(createMark(document, markSeed, 24));
  });
  $effect(() => {
    body?.replaceChildren(nodes ? renderCard(nodes.slice(0, 3), document) : '');
  });
  const format = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const dateText = $derived(date ? format.format(new Date(date)) : null);
  const untilText = $derived(expiresAt ? format.format(new Date(expiresAt)) : null);
</script>

<article
  class="mp-pub"
  data-size="card"
  bind:this={sheet}
  aria-label={name === null ? title || 'Untitled' : `${title || 'Untitled'}, in ${name}`}
>
  <div class="mp-pub-page">
    <!-- A card heads with the name in every layout: it is how a writer tells publications apart. An issue without a publication has none. -->
    <header class="mp-pub-head">
      {#if name !== null}
        <div class="mp-pub-masthead" bind:this={masthead}>
          <p class="mp-pub-name">{name}</p>
        </div>
      {/if}
      {#if number !== null || dateText || untilText}
        <p class="mp-pub-dateline">
          {#if number !== null}<span class="mp-pub-number"><span>No.</span> <span>{number}</span></span>{/if}
          {#if number !== null && dateText}<span class="mp-pub-dot" aria-hidden="true">·</span>{/if}
          {#if dateText && date}<time datetime={date.slice(0, 10)}>{dateText}</time>{/if}
          {#if untilText && expiresAt}<span class="mp-pub-until">Expires <time datetime={expiresAt}>{untilText}</time></span>{/if}
        </p>
      {/if}
      <h2 class="mp-pub-title">{title || 'Untitled'}</h2>
    </header>
    <div class="mp-pub-body" bind:this={body} inert></div>
  </div>
</article>
