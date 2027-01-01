<script lang="ts">
  // Studio's header: the shared site header (@manifest/brand shell.css). The lockup carries the
  // "Studio" label and links to the reader's home; the page's controls go in the right slot.
  import { LOCKUP_LABEL, SHELL, iconMarkup } from '@manifest/brand';
  import type { Snippet } from 'svelte';
  import { DRAWN_LOCKUP } from './drawn-lockup';
  import { readerHome } from './shell';

  /** `end` adds a class to the right slot (Home keeps .mp-corner-end, which positions the page's short notes). `onBack` adds the Back control, for a page opened from another. */
  let { end = '', onBack, children }: { end?: string; onBack?: () => void; children?: Snippet } = $props();

  const lockup = (element: HTMLElement) => element.replaceChildren(...DRAWN_LOCKUP.map((node) => node.cloneNode(true)));
</script>

<header class={SHELL.header}>
  <div class={SHELL.inner}>
    <div class={SHELL.start}>
      {#if onBack}<button type="button" class="mp-corner-control" aria-label="Back" data-tip="Back" onclick={onBack} data-part="back">{@html iconMarkup('back')}</button>{/if}
      <a class="mp-lockup" href={readerHome()} aria-label={LOCKUP_LABEL} {@attach lockup}></a>
    </div>
    <div class="{SHELL.end} {end}">{@render children?.()}</div>
  </div>
</header>
