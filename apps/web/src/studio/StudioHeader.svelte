<script lang="ts">
  // Studio's header: the shared site header (@manifest/brand shell.css). The lockup carries the
  // "Studio" label and links to the reader's home; the page's controls go in the right slot.
  import { createLockup, LOCKUP_LABEL, SHELL } from '@manifest/brand';
  import type { Snippet } from 'svelte';
  import { readerHome } from './shell';

  /** `end` adds a class to the right slot (Home keeps .mp-corner-end, which positions the page's short notes). */
  let { end = '', children }: { end?: string; children?: Snippet } = $props();

  const lockup = (element: HTMLElement) => {
    const made = createLockup(document, { surface: 'Studio' });
    element.replaceChildren(...made.childNodes);
  };
</script>

<header class={SHELL.header}>
  <div class={SHELL.inner}>
    <div class={SHELL.start}>
      <a class="mp-lockup" href={readerHome()} aria-label={LOCKUP_LABEL} {@attach lockup}></a>
    </div>
    <div class="{SHELL.end} {end}">{@render children?.()}</div>
  </div>
</header>
